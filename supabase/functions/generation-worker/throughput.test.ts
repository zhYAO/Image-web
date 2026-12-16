import { describe, expect, it, vi } from 'vitest';
import { createGenerationAssist, dispatchGenerationAssist } from '../_shared/generation-consumer';
import { createReferenceReader } from '../_shared/generation-runner';
import { generateOpenAiImage } from '../_shared/image-providers';

describe('Free worker queue assistance', () => {
  it('does no extra work when idle, processing a single image or draining unrelated sessions', () => {
    const wake = vi.fn();
    const assist = createGenerationAssist(wake);
    assist.claimed('a');
    assist.completed('a');
    assist.claimed('b');
    assist.completed('b');
    expect(wake).not.toHaveBeenCalled();
  });

  it('starts one helper on the second claim and at most one fresh helper after the claim window closes', () => {
    let time = 0;
    const wake = vi.fn();
    const assist = createGenerationAssist(wake, () => time);
    assist.claimed('a');
    assist.claimed('a');
    assist.claimed('a');
    expect(wake.mock.calls).toEqual([['a']]);
    time = 11_999;
    assist.completed('a');
    expect(wake).toHaveBeenCalledTimes(1);
    time = 12_200;
    assist.completed('a');
    assist.completed('a');
    assist.claimed('b');
    assist.claimed('b');
    assist.completed('b');
    expect(wake.mock.calls).toEqual([['a'], ['a']]);
  });

  it('only wakes a fixed same-project worker if work remains, without passing any photo, ID or prompt', async () => {
    const fetcher = vi.fn(async () => new Response('{}'));
    const options = { url: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co', apiKey: 'test', secret: 'local',
      fetcher, pending: async () => true, helper: false };
    await dispatchGenerationAssist({ ...options, helper: true });
    await dispatchGenerationAssist({ ...options, url: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co.invalid' });
    await dispatchGenerationAssist({ ...options, url: 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co@invalid.example' });
    await dispatchGenerationAssist({ ...options, pending: async () => false });
    expect(fetcher).not.toHaveBeenCalled();
    await dispatchGenerationAssist(options);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('https://aaaaaaaaaaaaaaaaaaaa.supabase.co/functions/v1/generation-worker?assist=1',
      expect.objectContaining({ method: 'POST', body: '{}', redirect: 'error' }));
    const failing = vi.fn(async () => { throw Error('connection unavailable'); });
    await expect(dispatchGenerationAssist({ ...options, fetcher: failing })).resolves.toBe(false);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

describe('private photos in the generation worker', () => {
  const file = new Blob(['real bytes'], { type: 'image/jpeg' });
  const ref = { id: 'upload', bucket: 'uploads', path: 'immutable/key', mimeType: 'image/jpeg' as const };
  it('shares a single download within an invocation and keeps each owner, session and path separate', async () => {
    const download = vi.fn(async () => file);
    const read = createReferenceReader(download);
    const results = await Promise.all([read('a', 's', ref), read('a', 's', ref)]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(results[0]).toBe(file);
    await read('b', 's', ref);
    await read('a', 'other', ref);
    await read('a', 's', { ...ref, path: 'other' });
    await createReferenceReader(download)('a', 's', ref);
    expect(download).toHaveBeenCalledTimes(5);
  });
  it('evicts failures and keeps memory bounded', async () => {
    const download = vi.fn(async () => file).mockRejectedValueOnce(new Error('failed'));
    const read = createReferenceReader(download, file.size);
    await expect(read('a', 's', ref)).rejects.toThrow('failed');
    await read('a', 's', ref);
    const next = { ...ref, id: 'other' };
    await read('a', 's', next);
    await read('a', 's', next);
    expect(download).toHaveBeenCalledTimes(4);
  });
  it.each([
    ['制作一张独立电商摄影成片，1:1，1K，白底主图。', 'low'],
    ['制作一张独立电商摄影成片，1:1，1K，使用效果图。', 'medium'],
    ['制作一张独立电商摄影成片，1:1，1K，配色与外观。', 'low'],
    ['制作一张独立电商摄影成片，1:1，1K，材质特写。', 'low'],
    ['ordinary user prompt', null],
    ['任务：制作一张完成设计的通用内容海报成品图。', null],
  ])('keeps original pixels and render quality for %s', async (prompt, budget) => {
    let form: FormData | undefined;
    await generateOpenAiImage({ aspectRatio: '1:1', resolution: '1K', prompt,
      references: [{ file, mimeType: 'image/jpeg' }], model: 'gpt-image-2.6-flare' }, 'test',
      async (_url, init) => {
        form = init?.body as FormData;
        return Response.json({ data: [{ b64_json: 'iVBORw0KGgo=' }] });
      });
    expect(form?.get('complexity')).toBe(budget);
    expect(form?.get('size')).toBe('1024x1024');
    expect(form?.get('quality')).toBe('medium');
    expect(form?.get('output_format')).toBe('png');
    expect(await (form?.get('image[]') as Blob).text()).toBe('real bytes');
  });
});
