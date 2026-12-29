import { photoGeometry } from '../images/photo-geometry';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_UPLOAD_BYTES,
  sampleProfileSchema,
  sampleReportSchema,
  sampleRequestSchema,
  type ProductRegion,
  type SampleProfile,
  type SampleReport,
} from '@zimage/domain';
import { ApiRouteError } from '../api-error';
import { decodeRaster, orientRaster, RASTER_LIMITS, withRasterWork } from '../images/raster-engine';
import { ownedReferenceMetadata } from './owned-references';

const unavailable = () =>
  new ApiRouteError({
    code: 'asset_expired',
    status: 410,
    retryable: false,
    message: '原图已失效或不属于当前会话。',
  });
const temporary = () =>
  new ApiRouteError({
    code: 'service_not_ready',
    status: 503,
    retryable: true,
    message: '原图暂时读取失败，请稍后重新观察。',
  });
const channel = (n: number) => n.toString(16).padStart(2, '0');
const whole = { x: 0, y: 0, w: 1, h: 1 };
type Tone = SampleProfile['tone'];
function tone(r: number, g: number, b: number): Tone {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 32) return 'neutral';
  if (g > r && g > b && g - r > 18) return 'green';
  if (b > g + 24 && r > g + 32 && Math.abs(r - b) < 70) return 'violet';
  return b >= r ? 'cool' : 'warm';
}

/** Photograph observations only. Never infer an SKU, readable text, function,
 * transparency of the product, or a material claim from these measurements. */
export function measureSample(owner: string, bytes: Uint8Array, region: ProductRegion = whole) {
  return withRasterWork(async () => {
    const { pixels, meta } = await decodeRaster(bytes, { ...RASTER_LIMITS, maxBytes: MAX_UPLOAD_BYTES });
    const { width, height, data } = orientRaster(pixels, meta.orientation);
    const fingerprint = createHash('sha256')
      .update(owner)
      .update(JSON.stringify([region.x, region.y, region.w, region.h]))
      .update(width + 'x' + height)
      .update(data)
      .digest('hex')
      .slice(0, 32);
    const sw = region.w * width,
      sh = region.h * height;
    const tones: Record<Tone, number> = { neutral: 0, warm: 0, cool: 0, green: 0, violet: 0 };
    const colors = new Map<string, number>();
    let n = 0,
      edge = 0,
      blank = 0,
      white = 0,
      dark = 0,
      left = 0,
      right = 0,
      nLeft = 0,
      nRight = 0;
    let sum = 0,
      squares = 0;
    const blocks = new Float64Array(64);
    const map = new Float32Array(80 * 80);
    for (let j = 0; j < 80; j++)
      for (let i = 0; i < 80; i++) {
        const x = Math.min(width - 1, Math.floor(region.x * width + (sw * (i + 0.5)) / 80));
        const y = Math.min(height - 1, Math.floor(region.y * height + (sh * (j + 0.5)) / 80));
        const k = (y * width + x) * 4;
        const r = data[k]!,
          g = data[k + 1]!,
          b = data[k + 2]!,
          a = data[k + 3]!;
        const lum = (r * 54 + g * 183 + b * 19) / 256;
        const rim = i < 6 || j < 6 || i >= 74 || j >= 74;
        map[j * 80 + i] = (lum * a) / 255 + 255 - a;
        const block = Math.floor(j / 10) * 8 + Math.floor(i / 10);
        blocks[block] = blocks[block]! + ((lum * a) / 255 + 255 - a) / 100;
        if (rim) {
          edge++;
          if (a < 32) blank++;
          else if (lum > 194) white++;
          else if (lum < 85) dark++;
        }
        if (a < 32) continue;
        n++;
        sum += lum;
        squares += lum * lum;
        if (i < 40) {
          left += lum;
          nLeft++;
        } else {
          right += lum;
          nRight++;
        }
        // A tiny saturated mark should not dominate a neutral product. Weight
        // central chroma without assuming that the whole background is an SKU.
        const color = tone(r, g, b);
        const weight = (rim ? 0.15 : i > 20 && i < 60 ? 2 : 1) * (color === 'neutral' ? 0.09 : 1);
        tones[color] += weight;
        const key = [r, g, b].map((v) => channel((v >> 5) * 32 + 16)).join('');
        colors.set(key, (colors.get(key) ?? 0) + weight);
      }
    if (n < 12)
      throw new ApiRouteError({
        code: 'bad_request',
        status: 400,
        retryable: false,
        message: '选区没有足够的可见像素，请检查原图。',
      });
    const average = sum / n;
    const contrast = Math.sqrt(Math.max(0, squares / n - average * average));
    const delta = left / Math.max(1, nLeft) - right / Math.max(1, nRight);
    const palette = [...colors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([key]) => key);
    const mean = blocks.reduce((count, v) => count + v, 0) / 64;
    const bits = Array.from(blocks, (v) => (v > mean ? '1' : '0')).join('');
    const structure = bits
      .match(/.{4}/g)!
      .map((s) => Number.parseInt(s, 2).toString(16))
      .join('');
    return sampleProfileSchema.parse({
      version: 1,
      fingerprint,
      structure,
      palette,
      geometry: photoGeometry(map, sw, sh),
      tone: Object.entries(tones).sort((a, b) => b[1] - a[1])[0]![0],
      ground:
        blank / edge > 0.55 ? 'clear' : white / edge > 0.6 ? 'light' : dark / edge > 0.58 ? 'dark' : 'mixed',
      light: average < 89 ? 'low' : average > 178 ? 'bright' : 'mid',
      contrast: contrast < 17 ? 'flat' : contrast > 63 ? 'high' : 'soft',
      clarity: Math.min(sw, sh) < 160 || contrast < 12 || n < 120 ? 'limited' : 'usable',
      angle: Math.abs(delta) < 18 || !nLeft || !nRight ? 'even' : delta > 0 ? 'left' : 'right',
    });
  });
}

type OwnedRow = Awaited<ReturnType<typeof ownedReferenceMetadata>>[number]['row'];
const cache = new Map<string, { expires: number; profile: SampleProfile }>();
// Only call after checking active, owner-scoped session and metadata. Cache
// no bytes or bearer URLs. A replacement receives a different immutable ID.
export async function profileOfAuthorizedRow(
  admin: SupabaseClient,
  userId: string,
  row: OwnedRow,
  region?: ProductRegion,
) {
  const expiry = Date.parse(row.upload_expires_at);
  if (row.user_id !== userId || !(expiry > Date.now())) throw unavailable();
  const key = JSON.stringify([userId, row.session_id, row.id, row.storage_path, row.size_bytes, region, 1]);
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.profile;
  const source = await admin.storage
    .from('uploads')
    .download(row.storage_path, {}, { signal: AbortSignal.timeout(20000) })
    .catch(() => {
      throw temporary();
    });
  if (source.error) {
    const status = Number(source.error.statusCode ?? source.error.status);
    if ([401, 403, 404, 410].includes(status)) throw unavailable();
    throw temporary();
  }
  if (!source.data || source.data.size !== row.size_bytes || source.data.size > MAX_UPLOAD_BYTES)
    throw unavailable();
  const profile = await measureSample(userId, new Uint8Array(await source.data.arrayBuffer()), region);
  if (!(expiry > Date.now())) throw unavailable();
  if (cache.size >= 192) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Math.min(expiry, Date.now() + 300_000), profile });
  return profile;
}

const historicalShot = z.object({
  id: z.string(),
  module: z.string().optional(),
  shoot: z.object({ source: z.enum(['sample', 'suggested']), environment: z.number().int().min(0).max(15) }),
});
async function recentDirections(userClient: SupabaseClient, userId: string, profile: SampleProfile) {
  // The FK on commerce_runs is (task_id,revision). A merely saved draft
  // or a rejected/unknown order must never displace a delivered direction.
  const load = async (other: boolean) => {
    const query = userClient
      .from('commerce_revisions')
      .select(
        'variant:plan->editor->direction->>variant,shots:plan->slots,commerce_tasks!inner(user_id,sessions!inner(status)),commerce_runs!inner(commerce_run_items!inner(slot_id,generations!generation_id!inner(status)))',
      )
      .eq('commerce_tasks.user_id', userId)
      .eq('commerce_tasks.sessions.status', 'active')
      .eq('commerce_runs.commerce_run_items.generations.status', 'succeeded')
      .in('plan->slots->0->shoot->>source', ['sample', 'suggested', 'white'])
      .order('created_at', { ascending: false });
    const field = 'plan->editor->direction->inputs->0->profile->>fingerprint';
    const { data, error } = await (other
      ? query.neq(field, profile.fingerprint).limit(2)
      : query.eq(field, profile.fingerprint).limit(9));
    if (error || !data) return;
    // Keep the three most recent creative sets and the three most recent
    // A+ layouts. Switching tools must not evict a just-delivered photo set.
    const used = new Set<number>(),
      recent: number[] = [];
    const counts = { detail: 0, set: 0 };
    const positions = Array.from({ length: 5 }, () => new Set<number>());
    for (const row of data) {
      const selected = new Set(
        (row.commerce_runs ?? []).flatMap((run) => run.commerce_run_items.map((item) => item.slot_id)),
      );
      if (!Array.isArray(row.shots)) continue;
      const delivered = row.shots.flatMap((shot, index) => {
        const parsed = historicalShot.safeParse(shot);
        return parsed.success && selected.has(parsed.data.id) ? [{ ...parsed.data, index }] : [];
      });
      if (!delivered.length) continue;
      const category = delivered[0]!.module ? 'detail' : 'set';
      if (counts[category]++ >= 3) continue;
      for (const shot of delivered) {
        used.add(shot.shoot.environment);
        if (category === 'set') positions[shot.index]?.add(shot.shoot.environment);
      }
      if (recent.length < 3 && row.variant != null && /^\d+$/.test(String(row.variant))) {
        const value = Number(row.variant);
        if (Number.isInteger(value) && value >= 0 && value < 16) recent.push(value);
      }
    }
    return { scenes: [...used], recent, positions };
  };
  // Read both windows in parallel under the caller's RLS. Different photos
  // influence only scene priority. Never copy identity, product facts or a
  // style lock across uploads, or lose one window when the other is down.
  const [same, other] = await Promise.all([
    load(false).catch(() => undefined),
    load(true).catch(() => undefined),
  ]);
  return {
    historyAvailable: !!same && !!other,
    recent: same?.recent ?? [],
    usedScenes: [...new Set([...(same?.scenes ?? []), ...(other?.scenes ?? [])])],
    adjacentScenes: other?.scenes,
    positionScenes: Array.from({ length: 5 }, (_, i) => [
      ...new Set([...(same?.positions[i] ?? []), ...(other?.positions[i] ?? [])]),
    ]),
  };
}

export async function observeOwnedSample(
  admin: SupabaseClient,
  userId: string,
  raw: unknown,
  userClient?: SupabaseClient,
): Promise<SampleReport> {
  const { sessionId, id, role, region } = sampleRequestSchema.parse(raw);
  const [entry] = await ownedReferenceMetadata(admin, userId, {
    sessionId,
    references: [{ id, role: role === 'product' ? 'product' : 'style' }],
  }).catch((error: unknown) => {
    if (error instanceof ApiRouteError && error.retryable) throw error;
    if (error instanceof TypeError) throw temporary();
    throw unavailable();
  });
  if (!entry) throw unavailable();
  const profile = await profileOfAuthorizedRow(admin, userId, entry.row, region);
  // These tables are read-only under the authenticated user's RLS, and
  // intentionally revoked for the service role used for private storage.
  const history =
    role === 'product' && userClient
      ? await recentDirections(userClient, userId, profile).catch(() => ({
          historyAvailable: false,
          recent: [],
        }))
      : { historyAvailable: role !== 'product', recent: [] };
  return sampleReportSchema.parse({ profile, ...history });
}
