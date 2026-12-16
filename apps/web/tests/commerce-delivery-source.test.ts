import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readDeliverySource } from '@/server/commerce/export-source';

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
