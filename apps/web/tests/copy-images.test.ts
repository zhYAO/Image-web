import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CommerceGateway, UploadReference } from '@zimage/domain';
import { useCopyImages } from '@/features/commerce/copy-images';
import * as copyFiles from '@/features/commerce/copy-image-file';

afterEach(() => { vi.restoreAllMocks(); });

function reference(text: string): UploadReference {
  const file = new File([text], 'coat.png', { type: 'image/png', lastModified: 123 });
  return { name: file.name, size: file.size, mimeType: file.type, status: 'ready', file };
}

function setup(references: UploadReference[]) {
  const encode = vi.spyOn(copyFiles, 'createCopyImageFile').mockImplementation(async file =>
    new File([file], 'copy-analysis.webp', {type:'image/webp'}));
  const upload = vi.fn().mockImplementation(async () => crypto.randomUUID());
  const { result, rerender } = renderHook((sessionId: string) => useCopyImages({
    sessionId, references, roleOf: () => 'product', keyOf: ref => ref.name,
    gateway: { upload } as unknown as CommerceGateway, target: async () => sessionId,
  }), { initialProps: crypto.randomUUID() as string });
  return { result, upload, encode, rerender };
}

it('shares in-flight analysis by file and session, including names with identical metadata', async () => {
  const a = reference('red'), b = reference('tan');
  const { result, upload, encode, rerender } = setup([a, b]);
  const source = result.current!;
  const [one, two] = await Promise.all([source.prepare(), source.prepare()]);
  expect(one).toEqual(two);
  expect(one.references[0]!.id).not.toBe(one.references[1]!.id);
  expect(encode).toHaveBeenCalledTimes(2);
  expect(upload).toHaveBeenCalledTimes(2);
  rerender(crypto.randomUUID());
  const next = await result.current!.prepare();
  expect(next.references[0]!.id).not.toBe(one.references[0]!.id);
  expect(upload).toHaveBeenCalledTimes(4);
});

it('evicts a failed upload, preserves the file, and keeps the requested role order', async () => {
  const a = reference('one');
  const saved = { ...reference('two'), file: undefined, id: crypto.randomUUID() };
  const { result, upload } = setup([a, saved]);
  upload.mockRejectedValueOnce(Error('上传失败'));
  await expect(result.current!.prepare()).rejects.toThrow('上传失败');
  const next = await result.current!.prepare(saved);
  expect(next.references).toHaveLength(2);
  expect(next.references[0]).toEqual({id: saved.id, role: 'product'});
  expect(upload).toHaveBeenCalledTimes(2);
  expect(a.id).toBeUndefined();
});

it('cancels during encoding before starting a private upload', async () => {
  const { result, encode, upload } = setup([reference('coat')]);
  const controller = new AbortController();
  encode.mockImplementationOnce(async () => {
    controller.abort();
    return new File(['c'], 'copy.webp');
  });
  await expect(result.current!.prepare(undefined, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(upload).not.toHaveBeenCalled();
});
