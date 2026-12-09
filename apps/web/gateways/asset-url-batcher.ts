import { assetUrlBatchResponseSchema, generationAssetUrlResponseSchema, WorkspaceError } from '@zimage/domain';
import type { z, ZodType } from 'zod';

type Signed = z.infer<typeof generationAssetUrlResponseSchema>;
type Json = <T>(path: string, schema: ZodType<T>, init?: RequestInit) => Promise<T>;
type Entry = { id: string; resolve: (signed: Signed) => void; reject: (reason: unknown) => void };

export function assetUrlBatcher(json: Json) {
  let queue: Entry[] = [];
  async function flush(entries: Entry[]) {
    try {
      if (entries.length === 1) {
        const entry = entries[0]!;
        entry.resolve(await json(`/api/generations/${entry.id}/asset-url`, generationAssetUrlResponseSchema));
        return;
      }
      const results = await json('/api/generations/asset-urls', assetUrlBatchResponseSchema, {
        method: 'POST', body: JSON.stringify({ ids: entries.map(entry => entry.id) }),
      });
      const byId = new Map(results.map(result => [result.generationId, result]));
      const codes = { asset_expired: 'ASSET_EXPIRED', not_found: 'NOT_FOUND', conflict: 'CONFLICT', network: 'NETWORK' } as const;
      for (const entry of entries) {
        const result = byId.get(entry.id);
        if (result && 'url' in result) entry.resolve(result);
        else entry.reject(new WorkspaceError({ code: codes[result?.error ?? 'network'], message: '图片暂时无法预览。', retryable: result?.error !== 'asset_expired' }));
      }
    } catch (error) { for (const entry of entries) entry.reject(error); }
  }
  const sign = (id: string) => new Promise<Signed>((resolve, reject) => {
    if (!queue.length) queueMicrotask(() => {
      const entries = queue;
      queue = [];
      for (let i = 0; i < entries.length; i += 24) void flush(entries.slice(i, i + 24));
    });
    queue.push({ id, resolve, reject });
  });
  return Object.assign(sign, { cancel() {
    for (const entry of queue) entry.reject(new Error("Asset owner changed"));
    queue = [];
  } });
}
