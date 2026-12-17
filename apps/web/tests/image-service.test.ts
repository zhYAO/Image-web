import { describe, expect, it, vi } from 'vitest';

import { createImageService, toImageSubmissionResponse, type GenerationSubmissionStore } from '@/server/image/image-service';

const userId = '00000000-0000-4000-8000-0000000000a1';
const sessionId = '10000000-0000-4000-8000-0000000000a1';

describe('image submission service', () => {
  it('preserves the apparel scene for queue admission and replay without widening chat or ordinary image requests', async () => {
    const referenceIds = Array.from({ length: 10 }, () => crypto.randomUUID());
    const params = { aspectRatio: '3:4' as const, resolution: '1K' as const, count: 1, referenceIds };
    const request = { prompt: '服装照片', params: { ...params, scene: 'apparel-catalog' as const }, sessionId };
    const key = crypto.randomUUID();
    const submit = vi.fn();
    const lookupSubmission = vi.fn();
    const service = createImageService({ submit, lookupSubmission } as GenerationSubmissionStore);
    const prepared = await service.prepare(userId, request, key, crypto.randomUUID());
    expect(prepared.config).toMatchObject(request.params);
    expect(prepared.source).toBe('direct');
    expect(prepared.skillId).toBeUndefined();
    await expect(service.prepare(userId, { ...request, params }, key, crypto.randomUUID())).rejects.toThrow();
    await expect(service.prepare(userId, request, key, crypto.randomUUID(), 'chat_tool')).rejects.toThrow();
    await expect(service.prepare(userId, { ...request, skillId: 'white-background' }, key, crypto.randomUUID())).rejects.toThrow();
    const batchId = crypto.randomUUID();
    lookupSubmission.mockResolvedValue({ ...prepared, batchId });
    await expect(service.submit(userId, request, key, crypto.randomUUID())).resolves.toMatchObject({ batchId });
    await expect(service.recover(userId, { ...request, params: { ...request.params, referenceIds: [...referenceIds].reverse() } }, key))
      .rejects.toMatchObject({ status: 409 });
    expect(submit).not.toHaveBeenCalled();
  });

  it('removes internal submission metadata from the public response', () => {
    expect(toImageSubmissionResponse({
      batchId: '30000000-0000-4000-8000-0000000000a1',
      deduplicated: false,
      sessionId,
      status: 'pending',
    })).toEqual({
      batchId: '30000000-0000-4000-8000-0000000000a1',
      sessionId,
      status: 'pending',
    });
  });

  it('resolves the registry snapshot and produces a stable request hash', async () => {
    const submit = vi.fn().mockResolvedValue({
      batchId: '30000000-0000-4000-8000-0000000000a1',
      deduplicated: false,
      sessionId,
      status: 'pending',
    });
    const service = createImageService({ submit } as GenerationSubmissionStore);
    const request = {
      params: { aspectRatio: '16:9' as const, count: 2, resolution: '1K' as const },
      prompt: '  极简商品图  ',
      sessionId,
      skillId: 'white-background',
    };

    await service.submit(userId, request, crypto.randomUUID(), crypto.randomUUID());
    await service.submit(userId, request, crypto.randomUUID(), crypto.randomUUID());

    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[0]?.[0]).toMatchObject({
      config: { aspectRatio: '16:9', count: 2, resolution: '1K', registryVersion: '2026-12-10.1' },
      model: 'gpt-image-2.6-flare',
      prompt: '极简商品图',
      provider: 'openai',
      skillVersion: '2.0.0',
      source: 'direct',
      userId,
    });
    expect(submit.mock.calls[0]?.[0].requestHash).toBe(submit.mock.calls[1]?.[0].requestHash);
  });

  it('rejects provider/model capabilities before reserving quota', async () => {
    const submit = vi.fn();
    const service = createImageService({ submit } as GenerationSubmissionStore);

    await expect(service.prepare(userId, {
      model: 'legacy-image-model',
      params: { aspectRatio: '1:1', count: 1, resolution: '1K' },
      prompt: 'invalid pair',
      provider: 'legacy-provider',
    }, crypto.randomUUID(), crypto.randomUUID())).rejects.toMatchObject({
      code: 'bad_request',
      message: '不支持当前生图配置，请刷新页面后重新确认生成设置。',
      status: 400,
    });
    expect(submit).not.toHaveBeenCalled();
  });
});
