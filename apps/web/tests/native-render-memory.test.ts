import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderCommerceImage } from '@/server/commerce/commerce-export';
import { readDeliverySource, renderDeliveryProof } from '@/server/commerce/export-source';
import { requireImageCapacity } from '@/server/native/image-tool';
import { solid } from './raster-fixture';

const sample = vi.hoisted(() => vi.fn(() => ({ used: 166, available: 490 })));
vi.mock('@/server/native/image-memory', () => ({ imageMemory: sample }));
const MiB = 1024 * 1024;
const gc = vi.fn();
const refused = { status: 503, code: 'service_not_ready', retryable: true };
let now = 100_000;

function source(size: number | Uint8Array) {
  const asStream = vi.fn(async () => ({
    data: new Response(typeof size === 'number' ? new Uint8Array(size) : Uint8Array.from(size)).body,
    error: null,
  }));
  const storage = { from: () => ({ download: () => ({ asStream }) }) };
  const client = { storage } as unknown as SupabaseClient;
  const owner = crypto.randomUUID();
  const get = (path: string) => readDeliverySource(client, path, owner, 'task', 'generation');
  return { get, asStream };
}

describe('native API panel admission under sustained load', () => {
  beforeEach(() => {
    gc.mockReset();
    sample.mockReset().mockReturnValue({ used: 166, available: 490 });
    vi.stubGlobal('gc', gc);
    vi.stubEnv('ZIMAGE_BACKEND', 'native');
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB', '264');
    now += 120_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rechecks actual memory before rendering and permits a recovered panel without changing pixels', async () => {
    const input = await solid(1056, 1408, '4587e5');
    const normal = await renderCommerceImage(input, 'png');
    expect(gc).not.toHaveBeenCalled();
    sample.mockReturnValue({ used: 235, available: 490 });
    gc.mockImplementationOnce(() => sample.mockReturnValue({ used: 188, available: 486 }));
    const recovered = await renderCommerceImage(input, 'png');
    expect(gc).toHaveBeenCalledOnce();
    expect(Buffer.from(recovered.bytes).equals(normal.bytes)).toBe(true);
    expect(sample).toHaveBeenCalledTimes(3);
  });

  it('fails closed when memory stays high, the host reserve is too small, or GC is unavailable', async () => {
    const input = await solid(64, 64, '334455');
    const paint = () => renderCommerceImage(input, 'png');
    sample.mockReturnValue({ used: 253, available: 228 });
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).not.toHaveBeenCalled();
    sample.mockReturnValue({ used: 253, available: 510 });
    expect(() => requireImageCapacity(8)).toThrow();
    expect(gc).not.toHaveBeenCalled();
    await expect(paint()).rejects.toMatchObject(refused);
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).toHaveBeenCalledOnce();
    now += 60_000;
    vi.stubGlobal('gc', undefined);
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).toHaveBeenCalledOnce();
  });

  it('separates the resident byte ceiling from the maximum supported source size', async () => {
    const medium = source(5 * MiB);
    await medium.get('one');
    await medium.get('two');
    await medium.get('one');
    expect(medium.asStream).toHaveBeenCalledTimes(3);
    const large = source(9 * MiB);
    const pair = await Promise.all([large.get('a'), large.get('a')]);
    expect(pair[0]).toHaveLength(9 * MiB);
    expect(pair[0]).toBe(pair[1]);
    expect(large.asStream).toHaveBeenCalledOnce();
    await large.get('a');
    expect(large.asStream).toHaveBeenCalledTimes(2);
    await expect(source(20 * MiB + 1).get('too-large')).rejects.toThrow(/source_too_large/);
  });

  it('never treats a collector call as evidence of available capacity', async () => {
    const input = await solid(64, 64, '112233');
    const paint = () => renderCommerceImage(input, 'png');
    sample.mockReturnValue({ used: 253, available: 490 });
    gc.mockImplementationOnce(() => sample.mockReturnValue({ used: 160, available: 220 }));
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).toHaveBeenCalledOnce();
    sample.mockReturnValue({ used: 253, available: 490 });
    now += 60_000;
    gc.mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).toHaveBeenCalledTimes(2);
    now += 60_000;
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB', '4');
    await expect(paint()).rejects.toMatchObject(refused);
    expect(gc).toHaveBeenCalledTimes(2);
  });

  it('keeps an active 5 MiB proof coalesced across another transfer and makes room for its output', async () => {
    const { get } = source(5 * MiB);
    const active = await get('a');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const paint = vi.fn(async () => {
      await gate;
      return { width: 1, height: 1, bytes: new Uint8Array(2 * MiB) };
    });
    const request = () => renderDeliveryProof(active, 'k', paint);
    const first = request();
    await get('b');
    expect(await get('a')).toBe(active);
    const second = request();
    release();
    const output = await first;
    expect(await second).toBe(output);
    expect(await request()).toBe(output);
    expect(paint).toHaveBeenCalledOnce();
  });

  it('coalesces concurrent rendering of the same large source without retaining it', async () => {
    const value = await source(9 * MiB).get('large');
    const render = vi.fn(async () => ({ width: 1, height: 1, bytes: new Uint8Array(1) }));
    const draw = () => renderDeliveryProof(value, 'k', render);
    const [a, b] = await Promise.all([draw(), draw()]);
    expect(a).toBe(b);
    expect(render).toHaveBeenCalledOnce();
    expect(await draw()).not.toBe(a);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('drops idle bytes under pressure but keeps simultaneous identical work coalesced', async () => {
    const { get, asStream } = source(await solid(64, 64, 'eeddff'));
    await get('idle');
    const active = await get('render');
    sample.mockReturnValue({ used: 252, available: 512 });
    gc.mockImplementationOnce(() => sample.mockReturnValue({ used: 197, available: 488 }));
    const render = vi.fn(() => renderCommerceImage(active, 'png'));
    const [a, b] = await Promise.all([
      renderDeliveryProof(active, 'render', render),
      renderDeliveryProof(active, 'render', render),
    ]);
    expect(a).toBe(b);
    expect(render).toHaveBeenCalledOnce();
    expect(await get('render')).toBe(active);
    await get('idle');
    expect(asStream).toHaveBeenCalledTimes(3);
  });
});
