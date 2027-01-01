import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readDeliverySource, discardDeliverySource, renderDeliveryProof } from '@/server/commerce/export-source';

function setup() {
  const asStream = vi.fn(async () => ({
    data: new Response(new Uint8Array([42])).body, error: null as Error | null,
  }));
  const admin = { storage: { from: () => ({ download: () => ({ asStream }) }) } } as unknown as SupabaseClient;
  const account = crypto.randomUUID();
  return { asStream, read: (path = 'private', owner: string = account, task = 'task', generation = 'generation') =>
    readDeliverySource(admin, path, owner, task, generation) };
}

describe('quick set delivery source cache', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('coalesces in-flight reads only for the same owner, task, generation and object', async () => {
    const { asStream, read } = setup();
    const [one, two] = await Promise.all([read(), read()]);
    expect(two).toBe(one);
    expect(await read()).toBe(one);
    expect(asStream).toHaveBeenCalledTimes(1);
    await read('private', 'another');
    await read('private', undefined, 'another');
    await read('private', undefined, undefined, 'another');
    await read('new-path');
    expect(asStream).toHaveBeenCalledTimes(5);
  });
  it('does not retain a failure or extend lifetime on access', async () => {
    vi.useFakeTimers();
    const { asStream, read } = setup();
    asStream.mockResolvedValueOnce({ error: new Error('unavailable'), data: null });
    await expect(read()).rejects.toThrow('source_unavailable');
    await read();
    vi.advanceTimersByTime(89_000);
    await read();
    expect(asStream).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1_001);
    await read();
    expect(asStream).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(90_000);
  });
  it('evicts old entries at the count and byte limits', async () => {
    const { asStream, read } = setup();
    for (let i = 0; i < 13; i++) await read('image-' + i);
    await read('image-0');
    expect(asStream).toHaveBeenCalledTimes(14);
    asStream.mockImplementation(async () => ({ data: new Response(new Uint8Array(7 * 1024 * 1024)).body, error: null }));
    await read('A'); await read('B'); await read('C');
    await read('B');
    expect(asStream).toHaveBeenCalledTimes(17);
    await read('A');
    expect(asStream).toHaveBeenCalledTimes(18);
  });
});

describe('bounded apparel photo transfers', () => {
  afterEach(() => { vi.useRealTimers(); });

  function transfer(interval: number, count: number) {
    vi.useFakeTimers();
    const stream = vi.fn((_: string, _options: unknown, { signal }: { signal: AbortSignal }) => ({
      asStream: async () => ({
        data: new ReadableStream<Uint8Array>({
          start(controller) {
            const timer = setInterval(() => {
              controller.enqueue(new Uint8Array([count]));
              if (!--count) { clearInterval(timer); controller.close(); }
            }, interval);
            signal.addEventListener('abort', () => {
              clearInterval(timer);
              controller.error(signal.reason);
            }, { once: true });
          },
        }),
        error: null,
      }),
    }));
    const admin = { storage: { from: () => ({ download: stream }) } } as unknown as SupabaseClient;
    const owner = crypto.randomUUID();
    return {
      read: (ttl: number) => readDeliverySource(admin, 'photo', owner, 'task', 'image', Date.now() + ttl),
      stream,
    };
  }

  it('allows a progressing photo to cross 20 seconds without starting another transfer', async () => {
    const { read, stream } = transfer(15_000, 3);
    const first = read(90_000);
    await vi.advanceTimersByTimeAsync(45_000);
    expect([...await first]).toEqual([3, 2, 1]);
    expect(await read(90_000)).toBe(await first);
    expect(stream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a later ZIP read without aborting another request for the same image', async () => {
    const { read, stream } = transfer(15_000, 3);
    const original = read(90_000);
    await vi.advanceTimersByTimeAsync(12_000);
    const expired = vi.fn();
    const waiting = read(6_000).catch(expired);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(expired).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(expired).toHaveBeenCalledWith(expect.objectContaining({
      status: 503, code: 'network', retryable: true,
    }));
    await waiting;
    expect(stream.mock.calls[0]![2].signal.aborted).toBe(false);
    const joined = read(80_000);
    await vi.advanceTimersByTimeAsync(27_000);
    expect(await joined).toBe(await original);
    expect(await read(1_000)).toBe(await original);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1); // Only cache eviction remains.
    await vi.advanceTimersByTimeAsync(90_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects an expired request even when a sibling is already reading the image', async () => {
    const { read, stream } = transfer(10, 1);
    const original = read(90_000);
    const result = read(0).catch(e => e);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toMatchObject({ status: 503, retryable: true });
    await expect(read(0)).rejects.toMatchObject({ status: 503 });
    expect([...await original]).toEqual([1]);
    expect(stream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clears waiters on a shared failure and lets a fresh request recover', async () => {
    const { read, stream } = transfer(10_000, 2);
    const original = read(5_000).catch(e => e);
    const waiter = read(90_000).catch(e => e);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await original).toMatchObject({ status: 503 });
    expect(await waiter).toBe(await original);
    expect(vi.getTimerCount()).toBe(0);
    const fresh = read(90_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect([...await fresh]).toEqual([2, 1]);
    expect(stream).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([[21_000, 90_000, 20_000], [10_000, 26_000, 26_000]])(
    'aborts on a stall or the remaining shared deadline (%i ms between chunks)',
    async (interval, ttl, limit) => {
      const { read, stream } = transfer(interval, 3);
      const first = read(ttl).catch(e => e);
      await vi.advanceTimersByTimeAsync(limit - 1);
      expect(stream.mock.calls[0]![2].signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(stream.mock.calls[0]![2].signal.aborted).toBe(true);
      expect(await first).toMatchObject({ status: 503, code: 'network', retryable: true });
      expect(vi.getTimerCount()).toBe(0);
      await expect(read(0)).rejects.toMatchObject({ status: 503 });
      expect(stream).toHaveBeenCalledTimes(1);
    },
  );
});

describe('native private proof reuse', () => {
  const painted = (n: number) => ({ bytes: new Uint8Array([n]), width: 1, height: 1 });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
  it('shares matching work and just one recent proof without extending its lifetime', async () => {
    vi.useFakeTimers();
    vi.stubEnv('ZIMAGE_BACKEND','native');
    const {read}=setup();
    const source=await read();
    const render=vi.fn(async () => painted(1));
    const proof=(key='a')=>renderDeliveryProof(source, key, render);
    const results=await Promise.all(Array.from({length:5},()=>proof()));
    expect(new Set(results).size).toBe(1);
    expect((await proof()).bytes[0]).toBe(1);
    expect(render).toHaveBeenCalledTimes(1);
    await proof('other');
    await proof();
    expect(render).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(9200);
    await proof();
    expect(render).toHaveBeenCalledTimes(4);
    discardDeliverySource(source);
  });
  it('separates owners and replacements even when the render options match', async () => {
    vi.stubEnv('ZIMAGE_BACKEND','native');
    const {read}=setup();
    const a=await read(), b=await read('private', 'second-'+crypto.randomUUID());
    const render=vi.fn(async ()=>painted(1));
    await Promise.all([renderDeliveryProof(a,'fit',render),renderDeliveryProof(b,'fit',render)]);
    expect(render).toHaveBeenCalledTimes(2);
    let done!: (value: ReturnType<typeof painted>) => void;
    const old=renderDeliveryProof(a,'new',()=>new Promise(resolve=>{done=resolve}));
    discardDeliverySource(a);
    const fresh=await read();
    await renderDeliveryProof(fresh,'new',render);
    done(painted(2));
    await old;
    expect((await renderDeliveryProof(fresh,'new',render)).bytes[0]).toBe(1);
    expect(render).toHaveBeenCalledTimes(3);
    discardDeliverySource(fresh);
    discardDeliverySource(b);
  });
  it('never pins a failed or oversized render and never caches other backends',async()=>{
    const {read}=setup();
    const a=await read();
    const render=vi.fn(async()=>painted(1));
    vi.stubEnv('ZIMAGE_BACKEND','supabase');
    await renderDeliveryProof(a,'key',render);
    await renderDeliveryProof(a,'key',render);
    expect(render).toHaveBeenCalledTimes(2);
    vi.stubEnv('ZIMAGE_BACKEND','native');
    render.mockRejectedValueOnce(new Error('busy'));
    await expect(renderDeliveryProof(a,'key',render)).rejects.toThrow('busy');
    render.mockResolvedValueOnce({...painted(1),bytes:new Uint8Array(4*1024*1024+1)});
    await renderDeliveryProof(a,'key',render);
    await renderDeliveryProof(a,'key',render);
    expect(render).toHaveBeenCalledTimes(5);
    discardDeliverySource(a);
    await renderDeliveryProof(a,'key',render);
    await renderDeliveryProof(a,'key',render);
    expect(render).toHaveBeenCalledTimes(7);
  });
});
