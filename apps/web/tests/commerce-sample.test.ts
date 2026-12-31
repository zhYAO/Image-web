import { Blob } from 'node:buffer';
import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sampleRequestSchema, sampleProfileSchema } from '@zimage/domain';
import { solid, exifJpeg } from './raster-fixture';
import { measureSample, observeOwnedSample } from '@/server/commerce-analysis/sample';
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
  it('never adds a new arc field to legacy observations, including cached v4 reports', async () => {
    const bytes = await raisedTop(45),
      photoId = crypto.randomUUID();
    const row = {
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
    const enabled = { ...request, readUpperArc: true };
    const read = (req: unknown) => observeOwnedSample(client, owner, req);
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
  it('checks active owner and asset metadata before every read, including cached profiles', async () => {
    const bytes = await solid(300, 300, '#111122', [[50, 10, 180, 280, '#084acc']]);
    const row = {
      id,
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
              commerce_runs: [{ commerce_run_items: [{ slot_id: 'current' }, { slot_id: 'blank' }] }],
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
      commerce_runs: [{ commerce_run_items: [{ slot_id: 'current' }] }],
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
      commerce_runs: [{ commerce_run_items: [{ slot_id: i === 3 ? 'pending' : 'done' }] }],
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
