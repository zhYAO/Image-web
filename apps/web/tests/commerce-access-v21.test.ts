import { Blob } from 'node:buffer';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/creation-library/route';
import { creationLibrary } from '@/server/commerce/creation-library';
import {
  authorizeCommercePlan,
  checkTransparentLogo,
  readLegacyAvailability,
  readTask,
  storagePlan,
} from '@/server/commerce/commerce-inputs';
import { writeRaster } from '@/server/images/raster-engine';
import { refPhoto } from '@/features/commerce/workbench/draft';
import { completed, draft, id } from './workbench-fixtures';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: auth }));
vi.mock('@/server/observability', () => ({ reportServerError: vi.fn() }));
const user = id(),
  session = id(),
  date = new Date().toISOString(),
  future = new Date(Date.now() + 3600000).toISOString();
function relation(data: unknown, error: unknown = null) {
  return {
    data,
    error,
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockReturnThis(),
  };
}
function setup(tables: Record<string, ReturnType<typeof relation>>) {
  const from = vi.fn((name: string) => tables[name]!);
  const download = vi.fn();
  const rpc = vi.fn().mockResolvedValue({ data: user, error: null });
  const client = { rpc, from, storage: { from: vi.fn(() => ({ download })) } } as unknown as SupabaseClient;
  auth.mockResolvedValue(client);
  return { client, rpc, from, download };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  auth.mockReset();
});
describe('V2.1 library access and pagination', () => {
  it('T14 rejects unauthorized readers and malformed cursors before reading any records', async () => {
    const { rpc, from } = setup({});
    rpc.mockResolvedValueOnce({ status: 401, error: { code: 'PGRST301' } });
    const get = () => GET(new Request('http://example.test/api/creation-library?kind=tasks&after=bogus'));
    expect((await get()).status).toBe(401);
    expect((await get()).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it('T12 T22 preserves the raw cursor even when a page ends in a retired revision, with only active V2.1 works visible', async () => {
    const after = id();
    const raw = Array.from({ length: 49 }, (_, i) => ({
      id: id(),
      revision: 2,
      session_id: session,
      updated_at: date,
      revisions: [
        { revision: 1, version: '1' },
        { revision: 2, version: i === 0 ? '1' : null },
      ],
    }));
    const tasks = relation(raw);
    const { rpc } = setup({ commerce_tasks: tasks });
    const result = await GET(
      new Request('http://example.test/api/creation-library?kind=tasks&after=' + after),
    );
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('private, no-store');
    expect(await result.json()).toEqual({
      kind: 'tasks',
      next: raw[47]!.id,
      tasks: [{ id: raw[0]!.id, sessionId: session, updatedAt: date }],
    });
    expect(rpc).toHaveBeenCalledWith('require_verified_user_id');
    expect(tasks.gt).toHaveBeenCalledWith('id', after);
    expect(tasks.eq.mock.calls).toEqual([
      ['user_id', user],
      ['sessions.status', 'active'],
      ['archived', false],
    ]);
  });
  it('T12 excludes matching generations and batches without hiding the rest of a session or returning private URLs', async () => {
    const asset = (active = true) => ({
      id: id(),
      status: 'succeeded',
      asset_status: 'active',
      asset_expires_at: active ? future : date,
      created_at: date,
      url: 'private',
    });
    const free = asset(),
      old = asset(false),
      paid = asset(),
      mixed = id(),
      paidBatch = id();
    const batch = (key: string, assets: unknown[]) => ({
      id: key,
      session_id: session,
      created_at: date,
      assets,
    });
    const batches = relation([
      batch(paidBatch, [asset()]),
      batch(mixed, [paid, free, old, { ...asset(), status: 'failed' }]),
    ]);
    const owned = relation([{ batch_id: paidBatch, generation_id: paid.id }]);
    const { client } = setup({ generation_batches: batches, commerce_run_items: owned });
    expect(await creationLibrary(client, user, { kind: 'images' })).toEqual({
      kind: 'images',
      batches: [
        {
          id: mixed,
          sessionId: session,
          createdAt: date,
          images: [
            { id: free.id, expired: false, expiresAt: future },
            { id: old.id, expired: true, expiresAt: date },
          ],
        },
      ],
    });
    expect(owned.in.mock.calls.map((call) => call[0])).toEqual(['batch_id', 'generation_id']);
    expect(batches.eq).toHaveBeenCalledWith('user_id', user);
    owned.error = Error('ownership unavailable');
    await expect(creationLibrary(client, user, { kind: 'images' })).rejects.toMatchObject({ status: 503 });
  });
});

describe('V2.1 apparel storage boundary', () => {
  const raster = async (alpha: number, accent: number) => {
    const data = new Uint8ClampedArray(80 * 80 * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = alpha;
    data[3] = accent;
    return writeRaster({ width: 80, height: 80, data }, 'png');
  };
  it('T05 checks actual PNG pixels, including fully transparent and fully opaque logos', async () => {
    expect(await checkTransparentLogo(await raster(0, 0))).toBe(false);
    expect(await checkTransparentLogo(await raster(255, 255))).toBe(false);
    expect(await checkTransparentLogo(await raster(0, 255))).toBe(true);
  });
  it('T05 checks ownership, session and expiry before reading a logo from private storage', async () => {
    const form = draft('apparel-catalog');
    form.photos.push(refPhoto(id(), 'logo'));
    const task = completed(form);
    const rows = form.photos.map((p) => ({
      id: p.id,
      user_id: user,
      session_id: session,
      status: 'active',
      write_state: 'ready',
      storage_bucket: 'uploads',
      storage_path: user + '/' + session + '/references/' + p.id,
      upload_expires_at: future,
      size_bytes: 1024,
      mime_type: 'image/png',
    }));
    const uploads = relation(rows);
    const sessions = relation({ id: session });
    const { client, download } = setup({ sessions, reference_uploads: uploads });
    const check = () => authorizeCommercePlan(client, user, task, session);
    rows[1]!.upload_expires_at = '2000-01-01';
    await expect(check()).rejects.toMatchObject({ status: 410 });
    rows[1]!.upload_expires_at = future;
    rows[0]!.storage_path = id() + '/' + session + '/references/' + rows[0]!.id;
    await expect(check()).rejects.toMatchObject({ status: 410 });
    expect(download).not.toHaveBeenCalled();
    expect(uploads.eq).toHaveBeenCalledWith('user_id', user);
    expect(uploads.eq).toHaveBeenCalledWith('session_id', session);
    rows[0]!.storage_path = user + '/' + session + '/references/' + rows[0]!.id;
    const logo = new Blob([await raster(0, 255)]);
    download
      .mockResolvedValueOnce({ data: new Blob([await raster(255, 255)]), error: null })
      .mockResolvedValue({ data: logo, error: null });
    await expect(check()).rejects.toMatchObject({ status: 400 });
    await expect(check()).resolves.toBeUndefined();
    expect(download).toHaveBeenCalledWith(rows[1]!.storage_path);
    // Capacity errors must not tell the user to replace a valid transparent logo.
    vi.stubEnv('ZIMAGE_BACKEND', 'native');
    vi.stubEnv('ZIMAGE_NATIVE_PYTHON', '/missing/isolated-decoder');
    await expect(check()).rejects.toMatchObject({ status: 503, retryable: true });
  });
  it('T22 maps only opted-in drafts and restores the saved module order and review status', async () => {
    const task = completed(draft('apparel-catalog'));
    expect(storagePlan(task)).toBe(task);
    vi.stubEnv('ZIMAGE_COMMERCE_LEGACY_STORAGE', 'true');
    const stored = storagePlan(task);
    expect(stored.scene).toBe('product-set');
    expect(task.scene).toBe('apparel-catalog');
    const restored = readTask(stored);
    expect(restored.scene).toBe('apparel-catalog');
    expect(restored.apparel).toEqual(task.apparel);
    expect(() => storagePlan(completed(draft('apparel-catalog', 7)))).toThrow('最多支持 6 张');
    const item = restored.runs[0]!.items[0]!;
    item.status = 'failed';
    const refs = relation([]);
    const images = relation([{ id: item.generationId, provider_submission_state: 'unknown' }]);
    const { client } = setup({ reference_uploads: refs, generations: images });
    const value = await readLegacyAvailability(client, user, restored);
    expect(value.runs[0]!.items[0]!.needsReview).toBe(true);
    expect(value.referenceExpiresAt?.[task.brief.productReferenceIds[0]!]).toBe(new Date(0).toISOString());
    expect(images.eq).toHaveBeenCalledWith('generation_batches.user_id', user);
    expect(images.eq).toHaveBeenCalledWith('generation_batches.session_id', task.sessionId);
    refs.error = Error('unavailable');
    await expect(readLegacyAvailability(client, user, restored)).rejects.toMatchObject({ status: 503 });
  });
});

it('resolves the saved session under owner RLS before inspecting private references', async () => {
  const form = draft(),
    task = completed(form);
  const rows = form.photos.map((p) => ({
    id: p.id,
    user_id: user,
    session_id: session,
    status: 'active',
    write_state: 'ready',
    storage_bucket: 'uploads',
    storage_path: user + '/' + session + '/references/' + p.id,
    upload_expires_at: future,
    size_bytes: 1024,
    mime_type: 'image/png',
  }));
  const storage = setup({
    sessions: relation({ id: session }),
    reference_uploads: relation(rows),
    commerce_tasks: relation(null, { code: '42501' }),
  });
  const binding = relation({ session_id: session });
  const reader = setup({ commerce_tasks: binding });
  const verify = () => authorizeCommercePlan(storage.client, user, task, undefined, task.id, reader.client);
  await expect(verify()).resolves.toBeUndefined();
  expect(storage.from).not.toHaveBeenCalledWith('commerce_tasks');
  expect(binding.eq).toHaveBeenCalledWith('user_id', user);
  expect(binding.eq).toHaveBeenCalledWith('id', task.id);
  binding.data = null;
  await expect(verify()).rejects.toMatchObject({ status: 410 });
  binding.error = { code: '503' };
  await expect(verify()).rejects.toMatchObject({ status: 503 });
});

it('gates new plans by stable owner and scene only after recovering an accepted write', async () => {
  const { createCommerceService } = await import('@/server/commerce/commerce-service');
  const { directionEnabled } = await import('@/server/commerce/commerce-rollout');
  const saved = completed(draft());
  vi.stubEnv('ZIMAGE_COMMERCE_DIRECTION_PERCENT', '5');
  vi.stubEnv('ZIMAGE_COMMERCE_DIRECTION_SCENES', 'product-set,product-main');
  expect(directionEnabled('00000000-0000-4000-8000-000000000000', 'product-set')).toBe(true);
  expect(directionEnabled('00000000-0000-4000-8000-000000000000', 'detail')).toBe(false);
  expect(directionEnabled('ffffffff-0000-4000-8000-000000000000', 'product-set')).toBe(false);
  vi.stubEnv('ZIMAGE_COMMERCE_DIRECTION_PERCENT', '0');
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: saved, error: null })
    .mockResolvedValue({ data: null, error: null });
  const write = () =>
    createCommerceService({ rpc }).dispatch(
      user,
      'create',
      undefined,
      { requestId: id(), sessionId: session, plan: saved },
      id(),
    );
  await expect(write()).resolves.toMatchObject({ id: saved.id });
  await expect(write()).rejects.toMatchObject({ status: 503 });
  expect(rpc).toHaveBeenCalledTimes(2);
});

it.each(['clone', 'apparel-catalog'] as const)(
  'uses the same provider compatibility hashes as the visible incremental quote for %s',
  async (tool) => {
    const { createCommerceService } = await import('@/server/commerce/commerce-service');
    const { fromTask } = await import('@/features/commerce/workbench/draft');
    const { buildPlan } = await import('@/features/commerce/workbench/plans');
    const { chargeableSlots } = await import('@/features/commerce/workbench/billing');
    const original = draft(tool, 3);
    if (tool === 'apparel-catalog') {
      original.photos[0]!.garmentView = 'detail';
      original.photos[1]!.garmentView = 'front';
      original.photos[2]!.garmentView = 'back';
    }
    const saved = completed(original);
    const form = fromTask(saved, 'adjust');
    const upload = (pid: string) => ({
      id: pid,
      user_id: user,
      session_id: session,
      status: 'active',
      write_state: 'ready',
      storage_bucket: 'uploads',
      storage_path: user + '/' + session + '/references/' + pid,
      upload_expires_at: future,
      size_bytes: 1024,
      mime_type: 'image/png',
    });
    const refs = relation(original.photos.map((p) => upload(p.id!)));
    const { client, rpc } = setup({ sessions: relation({ id: session }), reference_uploads: refs });
    const compile = async (plan: ReturnType<typeof buildPlan>) => {
      rpc
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: saved, error: null });
      await createCommerceService(client).dispatch(
        user,
        'create',
        undefined,
        { requestId: id(), sessionId: session, plan },
        id(),
      );
      const rows = rpc.mock.calls.at(-1)![1].p_compiled as {
        hash: string;
        slotId: string;
        prompt: string;
        compilerVersion: string;
      }[];
      if (tool === 'apparel-catalog') {
        const version = plan.apparel?.presentation?.version;
        if (version) {
          expect(rows.every((row) => row.compilerVersion === 'garment-' + version)).toBe(true);
          expect(rows[0]!.prompt).toContain('以第2张');
          expect(rows[1]!.prompt).toContain('以第3张');
          expect(rows[2]!.prompt).toContain('以第1张');
          expect(rows[1]!.prompt).not.toContain('在一张画面内有序展示');
        } else expect(rows[1]!.prompt).toContain('在一张画面内有序展示');
      }
      return Object.fromEntries(rows.map((row) => [row.slotId, row.hash]));
    };
    const before = await compile(buildPlan(original));
    if (tool === 'apparel-catalog') {
      form.apparel.sizeRows = [{ c0: 'M' }];
      expect(await compile(buildPlan(form))).toEqual(before);
      form.apparel.heroStyle = 'flat';
      const plan = buildPlan(form);
      const after = await compile(plan);
      const changed = plan.slots.filter((s) => before[s.id] !== after[s.id]).map((s) => s.id);
      expect(changed).toEqual([plan.slots[0]!.id]);
      expect(chargeableSlots(form, plan)).toEqual(changed);
      const v1 = buildPlan(original);
      v1.apparel!.presentation!.version = 1;
      expect(await compile(v1)).not.toEqual(before);
      delete v1.apparel!.presentation;
      expect(await compile(v1)).not.toEqual(before);
      return;
    }
    form.photos.reverse();
    expect(await compile(buildPlan(form))).toEqual(before);
    form.photos[1] = refPhoto(id(), 'style');
    refs.data = form.photos.map((p) => upload(p.id!));
    const plan = buildPlan(form);
    const after = await compile(plan);
    const newlyRequired = plan.slots.filter((s) => before[s.id] !== after[s.id]).map((s) => s.id);
    expect(newlyRequired).toEqual([plan.slots[1]!.id]);
    expect(chargeableSlots(form, plan)).toEqual(newlyRequired);
  },
);
