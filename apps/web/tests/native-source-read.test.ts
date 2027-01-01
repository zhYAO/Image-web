import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadExportSource, readDeliverySource } from '@/server/commerce/export-source';

const memory = vi.hoisted(() => vi.fn(() => ({ used: 192, available: 550 })));
vi.mock('@/server/native/image-memory', () => ({ imageMemory: memory }));

const refused = { status: 503, code: 'service_not_ready', retryable: true };
const original = () => new Response(new Uint8Array([1, 2, 3])).body!;

function storage(open: () => Promise<ReadableStream<Uint8Array>>) {
  const asStream = async () => ({ data: await open(), error: null });
  return {
    storage: { from: () => ({ download: () => ({ asStream }) }) },
  } as unknown as SupabaseClient;
}

describe('managed original reads', () => {
  beforeEach(() => {
    vi.stubEnv('ZIMAGE_BACKEND', 'native');
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB', '336');
    memory.mockReset().mockReturnValue({ used: 192, available: 550 });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('counts independent reads across route bundles while allowing shared work', async () => {
    vi.resetModules();
    const batch = await import('@/server/commerce/export-source');
    let ready!: () => void;
    const gate = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const open = vi.fn(async () => {
      await gate;
      return original();
    });
    const admin = storage(open);
    const owner = crypto.randomUUID();
    const read = (id: string) => readDeliverySource(admin, id, owner, 'task', id);
    const first = read('a');
    const second = batch.downloadExportSource(admin, 'b');
    const queued = ['c', 'd', 'e', 'f', 'g', 'h'].map(read);
    const shared = read('a');
    const extra = batch.downloadExportSource(admin, 'i');
    const all = Promise.allSettled([first, second, ...queued, shared, extra]);
    const before = open.mock.calls.length;
    ready();
    const done = await all;
    expect(before).toBe(2);
    expect(done.slice(0, 9).every((r) => r.status === 'fulfilled')).toBe(true);
    expect(done[9]).toMatchObject({ status: 'rejected', reason: refused });
    expect(await shared).toBe(await first);
    expect(open).toHaveBeenCalledTimes(8);
    expect(await read('i')).toHaveLength(3);
  });

  it('removes an expired waiting read without opening it or losing queue capacity', async () => {
    vi.useFakeTimers();
    let ready!: () => void;
    const gate = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const open = vi.fn(async () => {
      await gate;
      return original();
    });
    const admin = storage(open);
    const get = (id: number) => downloadExportSource(admin, String(id));
    const running = [get(0), get(1)];
    const expired = downloadExportSource(admin, 'late', Date.now() + 10);
    const check = expect(expired).rejects.toMatchObject({ status: 503, code: 'network', retryable: true });
    const waiting = [2, 3, 4, 5, 6].map(get);
    try {
      await vi.advanceTimersByTimeAsync(11);
      expect(open).toHaveBeenCalledTimes(2);
      waiting.push(get(7));
    } finally {
      ready();
      vi.useRealTimers();
    }
    await check;
    expect(await Promise.all([...running, ...waiting])).toHaveLength(8);
    expect(open).toHaveBeenCalledTimes(8);
  });

  it('checks capacity again for small originals immediately before making a contiguous copy', async () => {
    memory.mockReturnValueOnce({ used: 192, available: 500 }).mockReturnValue({ used: 324, available: 500 });
    await expect(
      downloadExportSource(
        storage(async () => original()),
        'tiny',
      ),
    ).rejects.toMatchObject(refused);
  });

  it('rechecks the actual tail at assembly even below the next MiB boundary', async () => {
    const crossing = storage(
      async () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024));
            controller.enqueue(new Uint8Array(321));
            controller.close();
          },
        }),
    );
    memory
      .mockReturnValueOnce({ used: 192, available: 550 })
      .mockReturnValueOnce({ used: 192, available: 550 })
      .mockReturnValue({ used: 323, available: 550 });
    await expect(downloadExportSource(crossing, 'late').then((data) => data.length)).rejects.toMatchObject(
      refused,
    );
  });

  it('returns capacity after open errors, interrupted streams and admission errors', async () => {
    const fails = storage(async () => {
      throw new Error('open');
    });
    const broken = storage(
      async () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error('interrupted'));
          },
        }),
    );
    for (let i = 0; i < 4; i++) {
      await expect(downloadExportSource(fails, 'x')).rejects.toThrow('open');
      await expect(downloadExportSource(broken, 'x')).rejects.toThrow('interrupted');
      memory.mockReturnValueOnce({ used: 300, available: 220 });
      await expect(downloadExportSource(fails, 'x')).rejects.toMatchObject(refused);
    }
    const ok = storage(async () => original());
    const results = await Promise.all(['a', 'b', 'c'].map((k) => downloadExportSource(ok, k)));
    expect(results.map((r) => r.length)).toEqual([3, 3, 3]);
  });

  it('cancels oversized streams and passes their slots to the next waiting readers in order', async () => {
    const opened: number[] = [];
    const cancel = vi.fn();
    const part = new Uint8Array(1024 * 1024);
    const get = (i: number) =>
      downloadExportSource(
        storage(async () => {
          opened.push(i);
          if (i === 2) throw new Error('cannot open');
          if (i > 2) return original();
          return new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(part);
            },
            cancel,
          });
        }),
        String(i),
      );
    const result = await Promise.allSettled([0, 1, 2, 3, 4].map(get));
    expect(opened).toEqual([0, 1, 2, 3, 4]);
    expect(cancel).toHaveBeenCalledTimes(2);
    for (const i of [0, 1]) {
      expect(result[i]).toMatchObject({ status: 'rejected', reason: { message: 'source_too_large' } });
    }
    expect(result[2]).toMatchObject({ status: 'rejected', reason: { message: 'cannot open' } });
    expect(result.slice(3).map((entry) => entry.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it.each([
    ['native', ''],
    ['supabase', '336'],
  ])('keeps unmanaged streams independent (%s)', async (backend, budget) => {
    vi.stubEnv('ZIMAGE_BACKEND', backend);
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB', budget);
    const client = storage(async () => original());
    const results = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((k) => downloadExportSource(client, k)));
    expect(results).toHaveLength(5);
    expect(memory).not.toHaveBeenCalled();
  });
});
