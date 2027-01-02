import { Blob } from 'node:buffer';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sampleRequestSchema, sampleProfileSchema, sampleReportSchema } from '@zimage/domain';
import { draft } from './workbench-fixtures';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { authorizeCommercePlan } from '@/server/commerce/commerce-inputs';
import { solid, exifJpeg } from './raster-fixture';
import { measureSample, observeOwnedSample, profileOfAuthorizedRow } from '@/server/commerce-analysis/sample';
const owner = crypto.randomUUID(),
  sessionId = crypto.randomUUID(),
  id = crypto.randomUUID();
const input = { sessionId, id, role: 'product', cameraVersion: 4 } as const;

describe('source-driven observation without another provider call', () => {
  // The top spans an obvious arc. A wide shoulder below a narrow neck, a
  // rectangle, an off-axis cut and a featureless background do not.
  function raisedTop(depth: number, body = true, width = 260, height = 480, tilt = 0) {
    const marks: Array<[number, number, number, number, string]> = [];
    const rx = Math.floor(width * 0.35);
    for (let dx = -rx; dx <= rx; dx++) {
      const dy = depth * (1 - Math.sqrt(1 - (dx / rx) ** 2));
      const top = Math.floor(30 + dy + tilt * dx);
      const bottom = body ? height - 30 : 30 + 2 * depth - dy;
      marks.push([width / 2 + dx, top, 1, Math.floor(bottom - top), '#23172d']);
    }
    return solid(width, height, '#eeeeee', marks);
  }
  it('measures a prominent curved top only on a clear complete upright subject', async () => {
    const good = await raisedTop(43);
    expect((await measureSample(owner, good)).upperArc).toBe(true);
    for (const bytes of [
      await raisedTop(8),
      await raisedTop(0),
      await raisedTop(42, false),
      await raisedTop(35, true, 460, 270),
      await raisedTop(0, true, 260, 480, 0.28),
      await solid(240, 460, '#eeeeee', [
        [60, 40, 120, 12, '#22112a'],
        [95, 52, 50, 110, '#392353'],
        [48, 162, 144, 270, '#222243'],
      ]),
      await solid(220, 460, '#333333', [[48, 16, 110, 420, '#eeeeee']]),
    ])
      expect((await measureSample(owner, bytes)).upperArc).toBeUndefined();
    expect((await measureSample(owner, good, { x: 0, y: 0, w: 1, h: 0.9 })).upperArc).toBeUndefined();
  });
  // One continuous colored column with a darker, oval boundary. A dome
  // alone, a flat band, short box, bright label or clipped base is ambiguous.
  function column(
    shape: 'rim' | 'dome' | 'band' | 'short' | 'cut' | 'label' | 'tilted' | 'open' = 'rim',
    color = '#c73542',
    alpha = 255,
  ) {
    const bars: Array<[number, number, number, number, string]> = [];
    for (let x = -60; x <= 60; x++) {
      const arc = Math.round(34 * Math.sqrt(1 - (x / 60) ** 2));
      const top = 65 - (shape === 'band' ? 34 : arc);
      const middle = 65 + (shape === 'dome' || shape === 'band' ? 34 : arc);
      const end = shape === 'short' ? 170 : shape === 'cut' ? 320 : 286;
      bars.push([160 + x, top, 1, middle - top, shape === 'label' ? '#dee2ff' : '#282439']);
      if (shape !== 'open' || Math.abs(x) > 24) bars.push([160 + x, middle, 1, end - middle, color]);
    }
    const width = shape === 'tilted' ? 640 : 320;
    return solid(
      width,
      320,
      '#31064c',
      bars.map(([x, y, w, h, t]) => [(x * width) / 320, y, (w * width) / 320, h, t]),
      alpha,
    );
  }
  it('only flags a bounded tall color field below a dark rim, independent of product hue', async () => {
    for (const color of ['#c73542', '#35c742', '#3542c7', '#b32fb3']) {
      const p = await measureSample(owner, await column('rim', color));
      expect(p.rimAboveColumn, color).toBe(true);
      expect(p.upperArc).toBeUndefined();
    }
    for (const shape of ['dome', 'band', 'short', 'cut', 'label', 'tilted', 'open'] as const)
      expect((await measureSample(owner, await column(shape))).rimAboveColumn, shape).toBeUndefined();
    expect((await measureSample(owner, await column('rim', undefined, 15))).rimAboveColumn).toBeUndefined();
    expect(
      (await measureSample(owner, await column(), { x: 0, y: 0, w: 1, h: 0.99 })).rimAboveColumn,
    ).toBeUndefined();
  });
  function observedPhoto(bytes: Uint8Array) {
    const photoId = crypto.randomUUID();
    const row = {
      source_generation_id: null,
      id: photoId,
      user_id: owner,
      session_id: sessionId,
      status: 'active',
      write_state: 'ready',
      upload_expires_at: '2099-01-01',
      storage_bucket: 'uploads',
      storage_path: owner + '/' + sessionId + '/references/' + photoId + '/test.png',
      size_bytes: bytes.length,
      mime_type: 'image/png',
    };
    const download = vi.fn(async () => ({ data: new Blob([new Uint8Array(bytes)]) }));
    const client = {
      from: (name: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          in: () => ({ data: [row] }),
          maybeSingle: () => ({ data: name === 'sessions' ? { id: sessionId } : null }),
        };
        return q;
      },
      storage: { from: () => ({ download }) },
    } as unknown as SupabaseClient;
    const request = { ...input, id: photoId };
    const read = (req: unknown, rim = false) =>
      observeOwnedSample(client, owner, req, undefined, false, false, rim);
    return { client, download, request, read };
  }
  it('strips the opt-in dark rim from old clients, other roles and regions without poisoning the cache', async () => {
    const { read, request, download } = observedPhoto(await column());
    const old = { ...request, readUpperArc: true };
    expect((await read(old)).profile).not.toHaveProperty('rimAboveColumn');
    expect((await read(old, true)).profile.rimAboveColumn).toBe(true);
    for (const variant of [
      { ...old, role: 'style' },
      { ...old, role: 'background' },
      { ...old, cameraVersion: undefined },
      { ...old, region: { x: 0, y: 0, w: 1, h: 1 } },
    ])
      expect((await read(variant, true)).profile).not.toHaveProperty('rimAboveColumn');
    expect((await read(old)).profile).not.toHaveProperty('rimAboveColumn');
    expect((await read(old, true)).profile.rimAboveColumn).toBe(true);
    expect(download).toHaveBeenCalledTimes(1);
  });
  it('uses server measurements to admit a rim camera while keeping older proofs valid', async () => {
    for (const shape of ['rim', 'dome'] as const) {
      const { read, request, client, download } = observedPhoto(await column(shape));
      const d = draft();
      d.description = '';
      d.retouchMode = 'first';
      d.set.mode = 'compact';
      const root = d.photos[0]!;
      root.id = request.id;
      root.report = await read(request);
      const legacy = buildPlan(d);
      expect(legacy.retouch!.goal.editor!.direction!.styling).toBe(15);
      await expect(authorizeCommercePlan(client, owner, legacy, sessionId)).resolves.toBeUndefined();
      root.report = await read(request, true);
      root.report.profile.rimAboveColumn = true;
      const order = buildPlan(d);
      expect(order.retouch!.goal.editor!.direction!.styling).toBe(23);
      const check = authorizeCommercePlan(client, owner, order, sessionId);
      if (shape === 'dome') await expect(check).rejects.toMatchObject({ status: 400 });
      else await expect(check).resolves.toBeUndefined();
      expect(download).toHaveBeenCalledTimes(1);
    }
  });
  it('never adds a new arc field to legacy observations, including cached v4 reports', async () => {
    const { read, request, download } = observedPhoto(await raisedTop(45));
    const enabled = { ...request, readUpperArc: true };
    expect((await read(enabled)).profile.upperArc).toBe(true);
    for (const legacy of [request, { ...enabled, cameraVersion: undefined }])
      expect((await read(legacy)).profile).not.toHaveProperty('upperArc');
    expect((await read(enabled)).profile.upperArc).toBe(true);
    expect(download).toHaveBeenCalledTimes(1);
  });
  it('uses visually upright pixels, not filenames, and only records known properties', async () => {
    const bytes = await solid(320, 480, '#ffffff', [[75, 20, 170, 440, '#c42327']]);
    const warm = await measureSample(owner, bytes);
    expect(sampleProfileSchema.parse(warm)).toMatchObject({
      tone: 'warm',
      ground: 'light',
      clarity: 'usable',
    });
    expect(await measureSample(owner, bytes)).toEqual(warm);
    expect(warm.geometry).toMatchObject({ axis: 'vertical', busy: false });
    const horizontal = await solid(600, 380, '#ffffff', [[100, 115, 410, 125, '#232021']]);
    expect((await measureSample(owner, horizontal)).geometry?.axis).toBe('horizontal');
    expect((await measureSample('another', bytes)).fingerprint).not.toEqual(warm.fingerprint);
    const narrow = await solid(273, 500, '#fffefe', [
      [20, 8, 220, 480, '#9f3446'],
      [20, 9, 220, 86, '#121218'],
    ]);
    expect((await measureSample(owner, narrow)).geometry?.busy).toBe(false);
    const noisy = await solid(
      400,
      400,
      '#aaaaaa',
      Array.from(
        { length: 20 },
        (_, i) => [i * 20, i * 20, 30, 30, '#141414'] as [number, number, number, number, string],
      ),
    );
    expect((await measureSample(owner, noisy)).geometry?.axis).toBe('diagonal');
    const two = await exifJpeg(await solid(600, 360, '#2255bb', [[0, 0, 300, 360, '#dc2517']]), 6);
    expect((await measureSample(owner, two, { x: 0, y: 0, w: 1, h: 0.5 })).tone).toBe('warm');
    expect((await measureSample(owner, two, { x: 0, y: 0.5, w: 1, h: 0.5 })).tone).toBe('cool');
    const dark = await solid(300, 300, '#0f1135', [[134, 45, 62, 208, '#c55a77']]);
    expect(await measureSample(owner, dark)).toMatchObject({ ground: 'dark', light: 'low' });
    expect((await measureSample(owner, await solid(25, 20, '#aabbcc'))).clarity).toBe('limited');
    await expect(measureSample(owner, await solid(300, 300, '#ffffff', [], 0))).rejects.toThrow(/可见/);
    await expect(measureSample(owner, Buffer.from('bad'))).rejects.toThrow();
    expect(sampleRequestSchema.safeParse({ ...input, region: { x: 0.5, y: 0, w: 1, h: 1 } }).success).toBe(
      false,
    );
  });
  it('locates visible transitions in an upright crop and separates perimeter colors from the product', async () => {
    const sample = await solid(360, 480, '#101010', [
      [0, 0, 50, 480, '#11229b'],
      [310, 0, 50, 480, '#a92896'],
      [66, 42, 228, 50, '#ffffff'],
      [66, 110, 228, 38, '#eeeeee'],
    ]);
    const a = await measureSample(owner, sample);
    expect(a.emphasis).toBe('upper');
    expect(a.edgeColors).toEqual(expect.arrayContaining(['blue', 'magenta']));
    const trimmed = await measureSample(owner, sample, { x: 0.17, y: 0, w: 0.65, h: 0.7 });
    expect(trimmed.edgeColors).toEqual([]);
    const neutral = await measureSample(owner, await solid(300, 300, '#808080'));
    expect(neutral.emphasis).toBe('even');
    expect(neutral.edgeColors).toEqual([]);
  });
  it.each(['session', 'metadata', 'storage'])(
    'keeps a temporary %s outage recoverable instead of reporting an expired photo',
    async (stage) => {
      const row = {
        id,
        user_id: owner,
        session_id: sessionId,
        status: 'active',
        write_state: 'ready',
        upload_expires_at: '2099-01-01',
        storage_bucket: 'uploads',
        storage_path: owner + '/' + sessionId + '/references/' + id + '/test.png',
        size_bytes: 512,
        mime_type: 'image/png',
      };
      const failure = { error: { message: 'unavailable', code: '503' }, data: null };
      const download = vi.fn(async () => failure);
      const client = {
        from: () => {
          const q = {
            select: () => q,
            eq: () => q,
            in: () => (stage === 'metadata' ? failure : { data: [row] }),
            maybeSingle: () => (stage === 'session' ? failure : { data: { id: sessionId } }),
          };
          return q;
        },
        storage: { from: () => ({ download }) },
      } as unknown as SupabaseClient;
      await expect(observeOwnedSample(client, owner, input)).rejects.toMatchObject({
        status: 503,
        retryable: true,
      });
      expect(download).toHaveBeenCalledTimes(stage === 'storage' ? 1 : 0);
    },
  );
  async function ownedSample(id: string) {
    const bytes = await solid(300, 300, '#111122', [[50, 10, 180, 280, '#084acc']]);
    const row = {
      id,
      source_generation_id: null,
      user_id: owner,
      session_id: sessionId,
      status: 'active',
      write_state: 'ready',
      upload_expires_at: '2099-01-01',
      storage_bucket: 'uploads',
      storage_path: owner + '/' + sessionId + '/references/' + id + '/reference.png',
      size_bytes: bytes.length,
      mime_type: 'image/png',
    };
    const download = vi.fn(async () => ({ data: new Blob([new Uint8Array(bytes)]) }));
    const client = {
      from: (name: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          in: () => ({ data: [row] }),
          maybeSingle: () => ({ data: name === 'sessions' ? { id: sessionId } : null }),
          order: () => q,
          limit: () => ({ data: [], error: null }),
        };
        return q;
      },
      storage: { from: () => ({ download }) },
    } as unknown as SupabaseClient;
    return { client, row, download };
  }

  describe('native sample reuse', () => {
    beforeEach(() => {
      vi.stubEnv('ZIMAGE_BACKEND', 'native');
      vi.stubEnv('ZIMAGE_NATIVE_PYTHON', '');
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it('reuses measurements across routes during review, with a fixed expiry and fresh access checks', async () => {
      const { row, client, download } = await ownedSample(crypto.randomUUID());
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      const read = () => observeOwnedSample(client, owner, { ...input, id: row.id });
      const observation = await read();
      clock.mockReturnValue(start + 8 * 60_000);
      // Next builds the observation and task-write routes as separate modules.
      vi.resetModules();
      const writeRoute = await import('@/server/commerce-analysis/sample');
      const check = () => writeRoute.profileOfAuthorizedRow(client, owner, row);
      const result = await check();
      expect(result.fingerprint).toBe(observation.profile.fingerprint);
      result.palette.pop();
      expect((await check()).palette).toEqual(observation.profile.palette);
      expect(download).toHaveBeenCalledTimes(1);
      for (const patch of [
        { status: 'deleted' },
        { write_state: 'pending' },
        { storage_bucket: 'generated' },
        { user_id: crypto.randomUUID() },
        { session_id: crypto.randomUUID() },
        { upload_expires_at: 'invalid' },
      ])
        await expect(
          writeRoute.profileOfAuthorizedRow(client, owner, { ...row, ...patch }),
        ).rejects.toMatchObject({ status: 410 });
      row.status = 'deleted';
      await expect(read()).rejects.toMatchObject({ status: 410 });
      row.status = 'active';
      expect(download).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(start + 20 * 60_000);
      await check();
      expect(download).toHaveBeenCalledTimes(2);
    });

    it('coalesces only identical reads and releases failed work for a later user action', async () => {
      const { client, row, download } = await ownedSample(crypto.randomUUID());
      const read = (region?: { x: number; y: number; w: number; h: number }) =>
        profileOfAuthorizedRow(client, owner, row, region);
      download.mockRejectedValueOnce(Error('unavailable'));
      const outcomes = await Promise.allSettled([read(), read(), read()]);
      for (const result of outcomes)
        expect(result).toMatchObject({ status: 'rejected', reason: { status: 503, retryable: true } });
      expect(download).toHaveBeenCalledTimes(1);
      const a = await Promise.all([read(), read(), read(), read()]);
      expect(new Set(a.map((p) => p.fingerprint)).size).toBe(1);
      expect(download).toHaveBeenCalledTimes(2);
      const region = { x: 0, y: 0.1, w: 0.8, h: 0.9 };
      const one = await read(region);
      const two = await read({ h: region.h, w: region.w, y: region.y, x: region.x });
      expect(one.fingerprint).toBe(two.fingerprint);
      expect(one.fingerprint).not.toBe(a[0]!.fingerprint);
      expect((await read({ ...region, x: 0.001 })).fingerprint).not.toBe(one.fingerprint);
      expect(download).toHaveBeenCalledTimes(4);
    });

    it('does not borrow another caller’s expiry while a measurement is in flight', async () => {
      const { client, row, download } = await ownedSample(crypto.randomUUID());
      const now = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const expired = profileOfAuthorizedRow(client, owner, {
        ...row,
        upload_expires_at: new Date(now + 1000).toISOString(),
      });
      const valid = profileOfAuthorizedRow(client, owner, row);
      clock.mockReturnValue(now + 1001);
      await expect(expired).rejects.toMatchObject({ status: 410 });
      expect((await valid).tone).toBe('cool');
      expect(download).toHaveBeenCalledTimes(1);
    });
  });

  function receipt(slot_id: string, generation_id: string = crypto.randomUUID(), status = 'succeeded') {
    return { slot_id, generation_id, generations: { status } };
  }

  function purchasedSet(variant: number, scene: number) {
    const task = crypto.randomUUID(),
      generation = crypto.randomUUID();
    const shot = (environment: number) => ({
      id: crypto.randomUUID(),
      shoot: { source: 'sample', environment },
    });
    const cover = { ...shot(variant), retouch: { kind: 'sample', neutral: false } };
    const other = shot(scene);
    const run = (...args: Parameters<typeof receipt>) => ({ commerce_run_items: [receipt(...args)] });
    const preview = {
      task_id: task,
      revision: 1,
      variant: String(variant),
      retouch_mode: 'first',
      retouch_stage: 'preview',
      proof_slot: cover.id,
      shots: [cover],
      commerce_runs: [run(cover.id), run(cover.id, generation)],
    };
    const accepted = {
      ...preview,
      revision: 2,
      retouch_stage: 'accepted',
      proof_task: task,
      proof_revision: '1',
      proof_generation: generation,
      shots: [cover, other, shot(15)],
      commerce_runs: [run(other.id), run(other.id)],
    };
    return { preview, accepted, run };
  }

  async function observations() {
    const request = { ...input, id: crypto.randomUUID() };
    const { client } = await ownedSample(request.id);
    return async (
      same: unknown[],
      adjacent: unknown[] = [],
      includeStudies = false,
      includeRooms = false,
      includeAdjacent = false,
    ) => {
      const urls: URL[] = [];
      const db = createClient('https://example.invalid', 'test-key', {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
          fetch: async (url) => {
            const target = new URL(String(url));
            urls.push(target);
            const query = target.searchParams;
            const fingerprint = query.get('plan->editor->direction->inputs->0->profile->>fingerprint');
            const rows = fingerprint?.startsWith('neq.') ? adjacent : same;
            return Response.json(rows.slice(0, Number(query.get('limit'))));
          },
        },
      });
      const result = await observeOwnedSample(
        client,
        owner,
        request,
        db,
        includeStudies,
        includeRooms,
        false,
        includeAdjacent,
      );
      expect(urls).toHaveLength(2);
      expect(urls.map((url) => url.searchParams.get('limit')).sort()).toEqual(['18', '20']);
      for (const { pathname, searchParams } of urls) {
        expect(pathname).toBe('/rest/v1/commerce_revisions');
        expect(searchParams.get('commerce_tasks.user_id')).toBe('eq.' + owner);
        expect(searchParams.get('commerce_tasks.sessions.status')).toBe('eq.active');
        expect(searchParams.get('commerce_runs.commerce_run_items.generations.status')).toBe('eq.succeeded');
        const fields = searchParams.get('select');
        expect(fields).toContain('proof_generation:plan->retouch->>generationId');
        expect(fields).toContain('slot_id,generation_id,generations!generation_id!inner(status)');
        expect(fields).not.toContain('goal');
      }
      return result;
    };
  }

  it('recalls the two most recent different delivered automatic areas past preview-only orders, on opt-in only', async () => {
    const read = await observations();
    const closeup = (composition: number, instruction = '', status = 'succeeded') => {
      const { accepted, run } = purchasedSet(1, composition);
      const detail = accepted.shots[1]!;
      return {
        ...accepted,
        shots: [
          accepted.shots[0],
          {
            ...detail,
            instruction,
            shoot: {
              ...detail.shoot,
              version: 2,
              styling: { version: 8, subject: 'unknown', look: 'diffuse' },
              light: 0,
              composition,
              evidence: 0,
              surface: 0,
              layout: 0,
              mood: 'natural',
              orientation: 'auto',
              views: [{ role: 'primary' }],
              staging: { revision: 4, kind: 'study', emphasis: 'even' },
              limited: false,
            },
          },
        ],
        commerce_runs: [run(detail.id, undefined, status)],
      };
    };
    const previews = Array.from({ length: 4 }, (_, i) => purchasedSet(i, 8).preview);
    const partial = purchasedSet(3, 7).accepted;
    const skipped = [partial, closeup(2, '只看底部'), closeup(1, '', 'failed'), closeup(1, '', 'unknown')];
    const rows = [...previews, ...skipped, closeup(0), closeup(9), closeup(1), closeup(2)];
    const legacy = await read(rows);
    expect(legacy).not.toHaveProperty('recentStudies');
    expect(await read(rows, [closeup(2)], true)).toEqual({
      ...(await read(rows, [closeup(2)])),
      recentStudies: ['upper', 'middle'],
    });
    expect(await read(skipped, [closeup(0)], true)).not.toHaveProperty('recentStudies');
    expect((await read([partial], [], true)).usedScenes).toEqual([7]);
  });

  it('retrieves only the last delivered automatic physical set for this sample, with the exact paid cover', async () => {
    const read = await observations();
    const physical = (
      variant: number,
      n: number,
      status = 'succeeded',
      instruction = '',
      kind = 'context',
      version = 12,
    ) => {
      const { accepted, preview, run } = purchasedSet(variant, n);
      const shot = (entry: (typeof accepted.shots)[number], role: string) => ({
        ...entry,
        instruction,
        shoot: {
          ...entry.shoot,
          version: 2,
          styling: { version, subject: 'vessel', look: 'diffuse' },
          light: 0,
          composition: 0,
          evidence: 0,
          surface: 0,
          layout: 0,
          mood: 'natural',
          orientation: 'auto',
          views: [{ role: 'primary' }],
          staging: { revision: 4, kind: role, emphasis: 'even' },
          limited: false,
        },
      });
      const cover = shot(preview.shots[0]!, 'signature');
      const room = shot(accepted.shots[1]!, kind);
      // Identification is by the frozen design and receipt, not slot parity.
      return {
        proof: { ...preview, shots: [cover] },
        rest: { ...accepted, shots: [cover, room], commerce_runs: [run(room.id, undefined, status)] },
      };
    };
    const first = physical(1, 14);
    const old = physical(11, 7);
    const foreign = [old.rest, old.proof];
    const skipped = [
      physical(7, 8, 'unknown').rest,
      physical(7, 3, 'failed').rest,
      physical(7, 9, 'succeeded', '固定地点').rest,
      physical(7, 2, 'succeeded', '', 'graphic').rest,
      physical(7, 12, 'succeeded', '', 'study').rest,
      physical(7, 4, 'succeeded', '', 'context', 9).rest,
    ];
    const history = [...skipped, first.rest, first.proof, ...foreign];
    const v1 = await read(history, foreign, true);
    expect(v1).not.toHaveProperty('recentRooms');
    const updated = await read(history, foreign, true, true);
    expect(updated).toEqual({ ...v1, recentRooms: [1, 14] });
    const cross = await read(history, foreign, true, true, true);
    expect(cross).toEqual({ ...updated, adjacentRooms: [11, 7] });
    expect(await read(history, skipped, true, true, true)).not.toHaveProperty('adjacentRooms');
    expect(await read(history, foreign, true, false, true)).not.toHaveProperty('adjacentRooms');
    for (const bad of [[], [1, 1], [1, 2, 3, 4], [-1], [16], [0.2], ['1']])
      expect(sampleReportSchema.safeParse({ ...v1, adjacentRooms: bad }).success).toBe(false);
    expect((await read([first.proof, ...foreign], [], true, true)).recentRooms).toEqual([1]);
    expect((await read([first.rest, ...foreign], [], true, true)).recentRooms).toEqual([14]);
    expect(await read(skipped, foreign, true, true)).not.toHaveProperty('recentRooms');
    for (const bad of [[], [1, 1], [1, 2, 3, 4], [-1], [16], [0.2], ['1']])
      expect(sampleReportSchema.safeParse({ ...v1, recentRooms: bad }).success).toBe(false);
  });

  it('counts first-shot proofs and their remaining purchases as one delivered set in both windows', async () => {
    const read = await observations();
    const a = purchasedSet(14, 0),
      b = purchasedSet(10, 8),
      c = purchasedSet(12, 11);
    // A compatible proof can predate the last edit. Even tied timestamps
    // must not require the accepted revision to come first.
    const continued = { ...a.accepted, proof_revision: '2', revision: 3 };
    const rows = [a.preview, continued, b.accepted, b.preview, c.accepted, c.preview];
    const history = await read(rows);
    expect(history.recent).toEqual([14, 10, 12]);
    expect(history.positionScenes).toEqual([[14, 10, 12], [0, 8, 11], [], [], []]);
    expect(history.usedScenes).toEqual([14, 0, 10, 8, 12, 11]);
    expect(history.framing?.set).toEqual([14, 10, 12]);
    const adjacent = await read([], rows);
    expect(adjacent.adjacentScenes).toEqual([14, 0, 10, 8]);
    expect(adjacent.otherPositions?.[0]).toEqual([12]);
    expect(JSON.stringify([history, adjacent])).not.toContain(a.preview.task_id);
    expect(JSON.stringify([history, adjacent])).not.toContain(a.accepted.proof_generation);
    const repeat = purchasedSet(14, 9);
    expect((await read([continued, repeat.accepted, repeat.preview, a.preview])).recent).toEqual([14, 14]);
  });

  it('requires both successful deliveries and the exact source before sharing a history entry', async () => {
    const read = await observations();
    const { preview, accepted, run } = purchasedSet(4, 2);
    const cover = preview.shots[0]!;
    expect((await read([preview])).usedScenes).toEqual([4]);
    expect((await read([accepted])).positionScenes).toEqual([[], [2], [], [], []]);
    for (const patch of [
      { proof_generation: crypto.randomUUID() },
      { proof_revision: '1x' },
      { proof_revision: '2' },
      { proof_task: crypto.randomUUID() },
      { task_id: crypto.randomUUID() },
      { proof_slot: crypto.randomUUID() },
      { retouch_stage: 'preview' },
      { retouch_mode: 'reference' },
      { shots: [{ ...cover, retouch: { kind: 'sample', neutral: true } }, accepted.shots[1]] },
      { shots: [{ ...cover, shoot: { source: 'sample', environment: 5 } }, accepted.shots[1]] },
    ]) {
      expect((await read([{ ...accepted, ...patch }, preview])).recent).toEqual([4, 4]);
    }
    expect(
      (await read([{ ...preview, commerce_runs: [{ commerce_run_items: [{ slot_id: cover.id }] }] }])).recent,
    ).toEqual([]);
    // The sample and chosen generation must be on the same successful item.
    const unrelated = {
      ...preview,
      commerce_runs: [run(cover.id), run(crypto.randomUUID(), accepted.proof_generation)],
    };
    expect((await read([accepted, unrelated])).recent).toEqual([4, 4]);
    const changed = { ...accepted, revision: 4, proof_revision: '3' };
    expect((await read([changed, accepted, preview])).recent).toEqual([4, 4]);
    const stamp = receipt(cover.id, accepted.proof_generation);
    const one = { ...stamp, generations: [stamp.generations] };
    const many = { ...stamp, generations: [stamp.generations, stamp.generations] };
    const asList = (item: typeof one) => ({ ...preview, commerce_runs: [{ commerce_run_items: [item] }] });
    expect((await read([accepted, asList(one)])).recent).toEqual([4]);
    expect((await read([accepted, asList(many)])).usedScenes).toEqual([2]);
    for (const status of ['failed', 'unknown']) {
      const next = { ...accepted, commerce_runs: [run(accepted.shots[1]!.id, undefined, status)] };
      expect((await read([next, preview])).usedScenes).toEqual([4]);
      const prior = { ...preview, commerce_runs: [run(cover.id, accepted.proof_generation, status)] };
      expect((await read([accepted, prior])).usedScenes).toEqual([2]);
    }
    for (const source of ['white', 'custom', 'background']) {
      const locked = { ...cover, shoot: { source, environment: 4 } };
      const prior = { ...preview, shots: [locked] };
      const next = { ...accepted, shots: [locked, accepted.shots[1]] };
      const report = await read([next, prior]);
      expect(report.usedScenes).toEqual([2]);
      if (source === 'custom') expect(report.framing?.custom).toEqual([4]);
    }
  });

  it('checks active owner and asset metadata before every read, including cached profiles', async () => {
    const { client, row, download } = await ownedSample(id);
    const result = await observeOwnedSample(client, owner, input);
    expect(result.profile.tone).toBe('cool');
    const lookup = vi.fn((relation: string) => {
      expect(relation).toBe('commerce_revisions');
      const q = {
        select: (spec: string) => {
          expect(spec).toContain('generations!generation_id!inner');
          return q;
        },
        eq: () => q,
        neq: () => q,
        in: () => q,
        order: () => q,
        limit: () => ({
          data: [
            {
              variant: '6',
              shots: [
                { id: 'current', shoot: { source: 'sample', environment: 8 } },
                { id: 'rejected', shoot: { source: 'sample', environment: 3 } },
                { id: 'blank', shoot: { source: 'white', environment: 9 } },
              ],
              commerce_runs: [{ commerce_run_items: [receipt('current'), receipt('blank')] }],
            },
            { variant: null },
            { variant: '1' },
          ],
          error: null,
        }),
      };
      return q;
    });
    const report = await observeOwnedSample(client, owner, input, {
      from: lookup,
    } as unknown as SupabaseClient);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(report.recent).toEqual([6]);
    expect(report.usedScenes).toEqual([8]);
    const rows = [1, 2, 3, 4, 5, 6, 7].map((variant) => ({
      variant,
      shots: [
        {
          id: 'current',
          module: variant % 2 === 0 ? '品牌首屏' : undefined,
          shoot: { source: 'sample', environment: variant },
        },
      ],
      commerce_runs: [{ commerce_run_items: [receipt('current')] }],
    }));
    const mixed = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          in: () => q,
          order: () => q,
          limit: (limit: number) => ({ data: rows.slice(0, limit) }),
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const directedRows = [
      'background',
      'custom',
      'style',
      'background',
      'background',
      'background',
      'faithful',
      'white',
    ].map((source, i) => ({
      variant: i,
      shots: [{ id: 'done', shoot: { source, environment: 1 } }],
      commerce_runs: [{ commerce_run_items: [receipt(i === 3 ? 'pending' : 'done')] }],
    }));
    const hasDirected = {
      from: () => {
        const q = {
          select: () => q,
          eq: () => q,
          neq: () => q,
          in: () => q,
          order: () => q,
          limit: () => ({ data: directedRows }),
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const constrained = await observeOwnedSample(client, owner, input, hasDirected);
    expect(constrained.framing).toMatchObject({ background: [0, 4, 5], custom: [1], style: [2] });
    const earlier = await observeOwnedSample(client, owner, { sessionId, id, role: 'product' }, hasDirected);
    expect(JSON.parse(JSON.stringify(earlier))).not.toHaveProperty('framing');
    expect(JSON.parse(JSON.stringify(earlier.profile))).not.toHaveProperty('edgeColors');
    expect(JSON.parse(JSON.stringify(earlier.profile))).not.toHaveProperty('emphasis');
    expect(constrained.adjacentFraming).toEqual({ background: [0, 4], custom: [1], style: [2] });
    expect(earlier).not.toHaveProperty('adjacentFraming');
    expect(constrained.usedScenes).toEqual([]);
    expect(constrained.recent).toEqual([]);
    const interleaved = await observeOwnedSample(client, owner, input, mixed);
    expect(interleaved.recent).toEqual([1, 2, 3]);
    expect(interleaved.usedScenes).toEqual([1, 2, 3, 4, 5, 6]);
    expect(interleaved.earlierPositions?.[0]).toContain(7);
    expect(interleaved.framing?.set).toEqual([1, 3, 5, 7]);
    expect(earlier).not.toHaveProperty('earlierPositions');
    // A separate upload of another SKU must see delivered creative work,
    // without mistaking another product's photos for the user's current one.
    const queries: string[][] = [];
    function history(fail: 'same' | 'other' | 'none') {
      return {
        from: () => {
          const keys: string[] = [];
          queries.push(keys);
          let other = false;
          const q = {
            select: () => q,
            eq: (name: string, value: string) => {
              keys.push(name + '=' + value);
              return q;
            },
            neq: (name: string, value: string) => {
              keys.push(name + '!=' + value);
              other = true;
              return q;
            },
            in: () => q,
            order: () => q,
            limit: (limit: number) => {
              if (fail === (other ? 'other' : 'same')) throw Error('test failure');
              const different = rows.slice(2).map((r) => ({
                ...r,
                shots: [...r.shots, { id: 'no-receipt', shoot: { source: 'sample', environment: 11 } }],
              }));
              return { data: other ? different.slice(0, limit) : rows.slice(0, 1) };
            },
          };
          return q;
        },
      } as unknown as SupabaseClient;
    }
    const adjacent = await observeOwnedSample(client, owner, input, history('none'));
    expect(adjacent.historyAvailable).toBe(true);
    expect(adjacent.recent).toEqual([1]);
    expect(adjacent.usedScenes).toEqual([1, 3, 4]);
    expect(adjacent.adjacentScenes).toEqual([3, 4]);
    expect(adjacent.positionScenes?.[0]).toEqual([1, 3]);
    expect(adjacent.positionScenes?.flat()).not.toContain(11);
    for (const filters of queries) {
      expect(filters).toEqual(
        expect.arrayContaining([
          'commerce_tasks.user_id=' + owner,
          'commerce_tasks.sessions.status=active',
          'commerce_runs.commerce_run_items.generations.status=succeeded',
        ]),
      );
    }
    expect(queries[1]?.some((f) => f.endsWith('fingerprint!=' + result.profile.fingerprint))).toBe(true);
    for (const failure of ['same', 'other'] as const) {
      const partial = await observeOwnedSample(client, owner, input, history(failure));
      expect(partial.historyAvailable).toBe(false);
      expect(partial.usedScenes).toEqual(failure === 'same' ? [3, 4] : [1]);
    }
    expect(await observeOwnedSample(client, owner, input)).toEqual(result);
    row.status = 'expired';
    await expect(observeOwnedSample(client, owner, input)).rejects.toMatchObject({ status: 410 });
    expect(download).toHaveBeenCalledOnce();
  });
});
