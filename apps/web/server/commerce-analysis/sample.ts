import { recentlyUploaded } from '../assets/recent-uploads';
import { alignedMarks } from '../images/aligned-marks';
import { isolatedRaster, runImageTool } from '../native/image-tool';
import { inspectRaster } from '../images/raster-header';
import { hasRimAboveColumn, hasUpperArc, photoGeometry } from '../images/photo-geometry';
import { createHash } from 'node:crypto';
import { deliveredSets, shotHistoryFields } from './shot-history';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_UPLOAD_BYTES,
  sampleProfileSchema,
  coloredNight,
  sampleReportSchema,
  sampleRequestSchema,
  type ProductRegion,
  type SampleProfile,
  type StudyArea,
  type SampleReport,
} from '@zimage/domain';
import { ApiRouteError } from '../api-error';
import { decodeRaster, orientRaster, RASTER_LIMITS, withRasterWork } from '../images/raster-engine';
import { activeReference, ownedReferenceMetadata } from './owned-references';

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

type EdgeColor = NonNullable<SampleProfile['edgeColors']>[number];

// Keep a clipped edge of the product or a tiny watermark from setting
// the color of the whole shoot. Look only for broad saturated regions.
function edgeColor(r: number, g: number, b: number): EdgeColor | undefined {
  if (Math.max(r, g, b) - Math.min(r, g, b) < 54) return;
  if (Math.min(r, b) - g > 35 && Math.min(r, b) > Math.max(r, b) * 0.52) return 'magenta';
  if (Math.min(g, b) - r > 35 && Math.min(g, b) > Math.max(g, b) * 0.62) return 'cyan';
  if (b > r && b > g) return 'blue';
  if (r >= g) return g > b + 40 ? 'amber' : 'red';
  return 'green';
}

// Salience is not segmentation. A band suggests a possible area to
// inspect on the primary photo, never a label or claim about an object.
function emphasis(map: Float32Array): SampleProfile['emphasis'] {
  const bands = [0, 0, 0];
  for (let y = 7; y < 73; y++)
    for (let x = 13; x < 67; x++) {
      const i = y * 80 + x;
      const change = Math.abs(map[i - 1]! - map[i + 1]!) + Math.abs(map[i - 80]! - map[i + 80]!);
      const j = Math.floor((y - 7) / 22);
      bands[j] = bands[j]! + Math.max(0, Math.min(change, 125) - 24);
    }
  const max = Math.max(...bands);
  if (max < 2000 || max < (bands[0]! + bands[1]! + bands[2]!) * 0.44) return 'even';
  return (['upper', 'middle', 'lower'] as const)[bands.indexOf(max)];
}

// Both decoders sample the same source coordinates. The constrained host
// returns only the requested pixels, plus a hash of all oriented RGBA rows.
async function samplePixels(owner: string, bytes: Uint8Array, region: ProductRegion) {
  const limits = { ...RASTER_LIMITS, maxBytes: MAX_UPLOAD_BYTES };
  const info = inspectRaster(bytes, limits);
  const width = info.orientation >= 5 ? info.height : info.width;
  const height = info.orientation >= 5 ? info.width : info.height;
  const seed = owner + JSON.stringify([region.x, region.y, region.w, region.h]) + width + 'x' + height;
  const axis = (n: number, start: number, span: number) =>
    Array.from({ length: 80 }, (_, i) => Math.min(n - 1, Math.floor(start * n + (span * n * (i + 0.5)) / 80)));
  const xs = axis(width, region.x, region.w);
  const ys = axis(height, region.y, region.h);
  const all = region.w === 1 && region.h === 1 && !region.x && !region.y;
  if (!isolatedRaster()) {
    const { pixels, meta } = await decodeRaster(bytes, limits);
    const source = orientRaster(pixels, meta.orientation);
    const fingerprint = createHash('sha256').update(seed).update(source.data).digest('hex').slice(0, 32);
    const data = new Uint8ClampedArray(80 * 80 * 4);
    for (let j = 0; j < 80; j++)
      for (let i = 0; i < 80; i++) {
        const offset = (ys[j]! * width + xs[i]!) * 4;
        data.set(source.data.subarray(offset, offset + 4), (j * 80 + i) * 4);
      }
    return { width, height, data, fingerprint, marks: all ? alignedMarks(source) : undefined };
  }
  const grids = [[xs, ys]];
  const scale = Math.min(1, 832 / Math.max(width, height));
  const w = Math.floor(width * scale), h = Math.floor(height * scale);
  const coordinates = (n: number) => Array.from({ length: n }, (_, i) => Math.floor((i + 0.5) / scale));
  const marksNeeded = all && Math.min(w, h) >= 160;
  if (marksNeeded) grids.push([coordinates(w), coordinates(h)]);
  const end = 16 + 80 * 80 * 4;
  const total = end + (marksNeeded ? w * h * 4 : 0);
  const output = await runImageTool('sample', bytes, info, total, { seed, grids });
  if (output.length !== total) throw temporary();
  const fingerprint = output.toString('hex', 0, 16);
  const data = output.subarray(16, end);
  const marks = marksNeeded ? alignedMarks({
    width: w, height: h, data: new Uint8ClampedArray(output.buffer, output.byteOffset + end, w * h * 4),
  }) : undefined;
  return { width, height, data, fingerprint, marks };
}

/** Photograph observations only. Never infer an SKU, readable text, function,
 * transparency of the product, or a material claim from these measurements. */
export function measureSample(owner: string, bytes: Uint8Array, region: ProductRegion = whole) {
  return withRasterWork(async () => {
    const { width, height, data, fingerprint, marks } = await samplePixels(owner, bytes, region);
    const sw = region.w * width,
      sh = region.h * height;
    const tones: Record<Tone, number> = { neutral: 0, warm: 0, cool: 0, green: 0, violet: 0 };
    const colors = new Map<string, number>();
    const perimeter = new Map<EdgeColor, number>();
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
        const k = (j * 80 + i) * 4;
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
        if (rim && a >= 192) {
          const hue = edgeColor(r, g, b);
          if (hue) perimeter.set(hue, (perimeter.get(hue) ?? 0) + 1);
        }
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
    const geometry = photoGeometry(map, sw, sh);
    const complete = !region.x && !region.y && region.w === 1 && region.h === 1;
    const upperArc = complete && contrast >= 12 && hasUpperArc(map, sw, sh, geometry);
    const profile = sampleProfileSchema.parse({
      version: 1,
      fingerprint,
      structure,
      palette,
      geometry,
      ...(upperArc && { upperArc: true as const }),
      marks,
      emphasis: emphasis(map),
      edgeColors: [...perimeter.entries()]
        .filter(([, weight]) => weight >= edge * 0.048)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([hue]) => hue),
      tone: Object.entries(tones).sort((a, b) => b[1] - a[1])[0]![0],
      ground:
        blank / edge > 0.55 ? 'clear' : white / edge > 0.6 ? 'light' : dark / edge > 0.58 ? 'dark' : 'mixed',
      light: average < 89 ? 'low' : average > 178 ? 'bright' : 'mid',
      contrast: contrast < 17 ? 'flat' : contrast > 63 ? 'high' : 'soft',
      clarity: Math.min(sw, sh) < 160 || contrast < 12 || n < 120 ? 'limited' : 'usable',
      angle: Math.abs(delta) < 18 || !nLeft || !nRight ? 'even' : delta > 0 ? 'left' : 'right',
    });
    if (complete && coloredNight(profile) && profile.contrast !== 'flat' && hasRimAboveColumn(data, sw, sh))
      profile.rimAboveColumn = true;
    return profile;
  });
}

type OwnedRow = Awaited<ReturnType<typeof ownedReferenceMetadata>>[number]['row'];
type Measurements = {
  results: Map<string, { expires: number; profile: SampleProfile }>;
  pending: Map<string, Promise<SampleProfile>>;
};

const measurements = (): Measurements => ({ results: new Map(), pending: new Map() });
const localMeasurements = measurements();
const shared = globalThis as typeof globalThis & { __zimageNativeMeasurements?: Measurements };

// Next.js can load the observation and task-write routes separately. Share
// only bounded measurements of immutable uploads, never bytes, credentials,
// history or permissions. Each route still checks its own live session first.
export async function profileOfAuthorizedRow(
  admin: SupabaseClient,
  userId: string,
  row: OwnedRow,
  region?: ProductRegion,
) {
  if (!activeReference(row, userId, row.session_id)) throw unavailable();
  const native = process.env.ZIMAGE_BACKEND === 'native';
  const { results, pending } = native
    ? (shared.__zimageNativeMeasurements ??= measurements())
    : localMeasurements;
  // A box spanning the complete upload measures exactly the same pixels
  // as an omitted region. Observation capabilities are applied after lookup.
  const box = region ?? whole;
  const key = JSON.stringify([
    2, isolatedRaster(), userId, row.session_id, row.id, row.storage_bucket,
    row.storage_path, row.mime_type, row.size_bytes, [box.x, box.y, box.w, box.h],
  ]);
  const cached = results.get(key);
  if (cached) {
    results.delete(key);
    if (cached.expires > Date.now()) {
      results.set(key, cached);
      return structuredClone(cached.profile);
    }
  }

  // The local store has its own timeout. A browser abort or a caller's
  // earlier expiry must not invalidate another authorized reader's result.
  const existing = native && pending.get(key);
  const work = existing || readSample(admin, userId, row, region);
  if (native && !existing && pending.size < 12) pending.set(key, work);
  try {
    const profile = await work;
    if (!activeReference(row, userId, row.session_id)) throw unavailable();
    const now = Date.now();
    for (const [id, entry] of results) if (entry.expires <= now) results.delete(id);
    if (!results.has(key)) {
      if (results.size >= 192) results.delete(results.keys().next().value!);
      const expires = Math.min(Date.parse(row.upload_expires_at), now + (native ? 20 : 5) * 60_000);
      results.set(key, { expires, profile });
    }
    return structuredClone(profile);
  } finally {
    if (pending.get(key) === work) pending.delete(key);
  }
}

async function readSample(admin: SupabaseClient, userId: string, row: OwnedRow, region?: ProductRegion) {
  const local = recentlyUploaded(row);
  const source = local ? { data: local, error: null } : await admin.storage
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
  return measureSample(userId, new Uint8Array(await source.data.arrayBuffer()), region);
}

async function recentDirections(
  userClient: SupabaseClient,
  userId: string,
  profile: SampleProfile,
  withCameras: boolean,
  includeStudies: boolean,
  includeRooms: boolean,
  includeAdjacent: boolean,
) {
  // The FK on commerce_runs is (task_id,revision). A merely saved draft
  // or a rejected/unknown order must never displace a delivered direction.
  const load = async (other: boolean) => {
    const query = userClient
      .from('commerce_revisions')
      .select(shotHistoryFields)
      .eq('commerce_tasks.user_id', userId)
      .eq('commerce_tasks.sessions.status', 'active')
      .eq('commerce_runs.commerce_run_items.generations.status', 'succeeded')
      .in(
        'plan->slots->0->shoot->>source',
        other && !withCameras
          ? ['sample', 'suggested', 'white']
          : ['sample', 'suggested', 'white', 'background', 'custom', 'style'],
      )
      .order('created_at', { ascending: false });
    const field = 'plan->editor->direction->inputs->0->profile->>fingerprint';
    const { data, error } = await (other
      ? query.neq(field, profile.fingerprint).limit(withCameras ? 20 : 14)
      : query.eq(field, profile.fingerprint).limit(18));
    if (error || !data) return;
    // Keep the three most recent creative sets and the three most recent
    // A+ layouts. Switching tools must not evict a just-delivered photo set.
    const used = new Set<number>(),
      recent: number[] = [];
    const counts = { detail: 0, set: 0 };
    const framing: NonNullable<SampleReport['framing']> = {};
    const positions = Array.from({ length: 5 }, () => new Set<number>());
    const earlier = Array.from({ length: 5 }, () => new Set<number>());
    let otherSceneCount = 0;
    const studies = new Set<StudyArea>();
    let rooms: number[] | undefined;
    const readPhysical = includeRooms && (!other || includeAdjacent);
    for (const row of deliveredSets(data, includeStudies && !other, readPhysical)) {
      const { delivered } = row;
      // A supplied room or custom instruction fixes the scenery. Rotate
      // the camera independently, without treating its unused environment
      // number as delivery of a free studio setting.
      const value =
        typeof row.variant === 'number' || (typeof row.variant === 'string' && /^\d+$/.test(row.variant))
          ? Number(row.variant)
          : NaN;
      const valid = Number.isInteger(value) && value >= 0 && value < 16;
      const free = delivered.filter(({ shoot }) => shoot.source === 'sample' || shoot.source === 'suggested');
      const category = delivered[0]!.module ? 'detail' : 'set';
      // The position lists also contain older and adjacent products. Keep
      // the two latest sets separate after merging paid previews. Graphic,
      // study and failed slots must never reserve a physical location.
      if (readPhysical && !rooms && valid && category === 'set') {
        const shown = new Set(free.flatMap(s => s.room === undefined ? [] : [s.room]));
        if (shown.size && shown.size <= 3) rooms = [...shown];
      }
      // Look past preview-only revisions before the general three-set cap.
      if (valid && category === 'set')
        for (const s of free) if (s.study && studies.size < 2) studies.add(s.study);
      if (valid && (!other || withCameras)) {
        const source = delivered[0]!.shoot.source;
        const scope =
          category === 'detail' || free.length
            ? category
            : source === 'background' || source === 'style'
              ? source
              : 'custom';
        const previous = (framing[scope] ??= []);
        if (previous.length < (other ? 2 : 12) && !previous.includes(value)) previous.push(value);
      }
      if (!free.length) continue;
      // A fixed backdrop takes up a camera position, not a free setting.
      if ((other && otherSceneCount++ >= 2) || counts[category]++ >= 3) {
        // Keep older same-position collisions visible without letting
        // stale work crowd out the most recently successful sets.
        if (category === 'set') for (const shot of free) earlier[shot.index]?.add(shot.shoot.environment);
        continue;
      }
      for (const shot of free) {
        used.add(shot.shoot.environment);
        if (category === 'set') positions[shot.index]?.add(shot.shoot.environment);
      }
      if (valid && recent.length < 3) recent.push(value);
    }
    return { scenes: [...used], recent, positions, framing, earlier, studies, rooms };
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
    ...(same?.studies.size && { recentStudies: [...same.studies] }),
    ...(same?.rooms && { recentRooms: same.rooms }),
    ...(other?.rooms && { adjacentRooms: other.rooms }),
    framing: same?.framing,
    adjacentFraming: other?.framing,
    earlierPositions: same?.earlier.map((values) => [...values]),
    otherPositions: other?.earlier.map((values) => [...values]),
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
  readStudies = false,
  readRooms = false,
  readRim = false,
  readAdjacent = false,
): Promise<SampleReport> {
  const { sessionId, id, role, region, cameraVersion, readUpperArc } = sampleRequestSchema.parse(raw);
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
  const original = cameraVersion === 4 && role === 'product' && !region;
  const history =
    (role === 'product' || (role === 'style' && cameraVersion === 4)) && userClient
      ? await recentDirections(userClient, userId, profile, cameraVersion === 4,
        readStudies && original, readRooms && original, readAdjacent && original).catch(() => ({
          historyAvailable: false,
          recent: [],
        }))
      : { historyAvailable: role !== 'product', recent: [] };
  // A page opened before the rollout still parses strict v1 objects.
  const report = sampleReportSchema.parse({ profile, ...history });
  if (!readUpperArc || !original) delete report.profile.upperArc;
  if (!readRim || !original) delete report.profile.rimAboveColumn;
  if (cameraVersion !== 4) {
    delete report.framing;
    delete report.adjacentFraming;
    delete report.earlierPositions;
    delete report.otherPositions;
    delete report.profile.emphasis;
    delete report.profile.edgeColors;
    delete report.profile.marks;
  }
  return report;
}
