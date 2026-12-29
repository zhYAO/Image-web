import { z } from 'zod';

const hex = (n: number) => z.string().regex(new RegExp('^[0-9a-f]{' + n + '}$'));
const sketch = z
  .object({
    digest: hex(64),
    marks: z.number().int().min(5).max(16).optional(),
    structure: hex(128),
    texture: hex(64),
    chroma: hex(128).optional(),
    axis: z.enum(['horizontal', 'vertical', 'diagonal']).optional(),
    edges: z.array(z.enum(['top', 'bottom', 'left', 'right'])).max(4),
  })
  .strict();
export const inspectionSchema = z.object({ version: z.literal(1), source: sketch, final: sketch }).strict();
export type PictureSketch = z.infer<typeof sketch>;
export type CommerceInspection = z.infer<typeof inspectionSchema>;

// Compare the uploaded photograph with the generated canvas. The two
// sketches on an export alone are pre/post framing of the same generation.
export function checkMarks(original?: number, canvas?: number) {
  if (!original) return;
  const cue = '原片疑似有一排 ' + original + ' 个等距暗点，';
  if (canvas === original) return;
  return (
    cue +
    (canvas ? '生成原画疑似有 ' + canvas + ' 个。' : '生成原画未辨清。') +
    '可能受背景或视角影响，请放大核对实物细节。'
  );
}

export function decodeInspection(header?: string | null) {
  if (!header || header.length > 1600) return;
  try {
    return inspectionSchema.parse(JSON.parse(header));
  } catch {
    return;
  }
}

// The 8 x 8 light field and texture map are deliberately coarse screening
// signals. Separate the perimeter from the subject area and mean-center
// brightness, including for horizontal flips. This never approves a product,
// rejects a payment or triggers a new model call.
const decode = (s: string, n: number) =>
  Array.from({ length: 64 }, (_, i) => parseInt(s.slice(i * n, i * n + n), 16));
const fields = (s: PictureSketch) => ({
  luma: decode(s.structure, 2),
  texture: decode(s.texture, 1),
  chroma: s.chroma ? decode(s.chroma, 2) : undefined,
});
type Fields = ReturnType<typeof fields>;
const colorDistance = (u: number, v: number) => Math.abs((u >> 4) - (v >> 4)) + Math.abs((u & 15) - (v & 15));
function metrics(a: Fields, b: Fields, flip: boolean) {
  const { luma: x, texture: tx, chroma: cx } = a;
  const { luma: y, texture: ty, chroma: cy } = b;
  const mx = x.reduce((sum, v) => sum + v, 0) / 64,
    my = y.reduce((sum, v) => sum + v, 0) / 64;
  let rimLight = 0,
    rimTexture = 0;
  let xx = 0,
    yy = 0,
    xy = 0,
    rim = 0,
    texture = 0,
    hash = 0;
  let chroma = 0,
    outer = 0,
    inner = 0,
    magnitude = 0,
    energyX = 0,
    energyY = 0;
  for (let i = 0; i < 64; i++) {
    const j = flip ? i ^ 7 : i;
    const p = x[i]! - mx,
      q = y[j]! - my;
    xx += p * p;
    yy += q * q;
    xy += p * q;
    texture += Math.abs(tx[i]! - ty[j]!);
    const border = i < 8 || i >= 56 || i % 8 === 0 || i % 8 === 7;
    if (border) {
      rim += Math.abs(p - q);
      rimLight += Math.abs(x[i]! - y[j]!);
      rimTexture += Math.abs(tx[i]! - ty[j]!);
    }
    magnitude += Math.abs(x[i]! - y[j]!);
    if (cx && cy) {
      const u = cx[i]!,
        v = cy[j]!;
      const delta = colorDistance(u, v);
      chroma += delta;
      if (border) outer += delta;
      else {
        const redA = (u >> 4) - (u & 15),
          redB = (v >> 4) - (v & 15);
        inner += Math.abs(redA - redB);
        energyX += redA ** 2;
        energyY += redB ** 2;
      }
    }
    if (p >= 0 !== q >= 0) hash++;
  }
  return {
    chroma: chroma / 64,
    outer: outer / 28,
    inner: inner / 36,
    magnitude: magnitude / 64,
    energy: Math.min(energyX, energyY) / 36,
    correlation: xy / Math.sqrt(xx * yy || 1),
    hash,
    texture: texture / 64,
    rim: rim / 28,
    sameBorder: !!cx && !!cy && rimLight / 28 < 18 && rimTexture / 28 < 1.6 && outer / 28 < 1.2,
    contrast: Math.sqrt(Math.min(xx, yy) / 64),
  };
}
// Check a shift of one or two eighths on either axis only if the unshifted
// perimeter agrees in color, light and texture. Never wrap around an edge.
// At least 48 cells must overlap and both fields must contain real structure.
function translated(a: Fields, b: Fields, dx: number, dy: number) {
  let luma = 0,
    texture = 0,
    chroma = 0,
    sx = 0,
    sy = 0,
    xx = 0,
    yy = 0,
    xy = 0;
  const count = (8 - Math.abs(dx)) * (8 - Math.abs(dy));
  for (let y = Math.max(-dy, 0); y < Math.min(8, 8 - dy); y++) {
    for (let x = Math.max(-dx, 0); x < Math.min(8, 8 - dx); x++) {
      const i = y * 8 + x,
        j = i + dy * 8 + dx;
      const p = a.luma[i]!,
        q = b.luma[j]!;
      luma += Math.abs(p - q);
      texture += Math.abs(a.texture[i]! - b.texture[j]!);
      chroma += colorDistance(a.chroma![i]!, b.chroma![j]!);
      if (luma > 21 * count || texture > 3.15 * count || chroma > 1.4 * count) return false;
      sx += p;
      sy += q;
      xx += p * p;
      yy += q * q;
      xy += p * q;
    }
  }
  const vx = xx - (sx * sx) / count,
    vy = yy - (sy * sy) / count;
  return Math.min(vx, vy) >= 64 * count && xy - (sx * sy) / count > 0.55 * Math.sqrt(vx * vy);
}

export function comparePhotos(a: PictureSketch, b: PictureSketch) {
  if (a.digest === b.digest) return 'exact' as const;
  const x = fields(a),
    y = fields(b);
  let checkShift = false;
  for (const flip of [false, true]) {
    const { contrast, correlation, rim, hash, texture, chroma, outer, inner, energy, magnitude, sameBorder } =
      metrics(x, y, flip);
    if (!flip && sameBorder && contrast >= 8) checkShift = true;
    // A strong color boundary (e.g. colored rim lights) can remain
    // recognizable even when the bright side of a scene changes.
    const colorLayout =
      energy > 10 && inner < 2 && magnitude <= 23 && outer < 6 && texture <= 2.3 && rim < 26;
    const structure =
      chroma < 1.7 && outer < 2 && (correlation >= 0.9 || (correlation >= 0.78 && hash <= 11));
    if (contrast >= 8 && texture <= 2.5 && rim <= 30 && (structure || colorLayout))
      return flip ? ('mirror' as const) : ('similar' as const);
  }
  if (checkShift)
    for (const n of [-2, -1, 1, 2]) {
      if (translated(x, y, n, 0) || translated(x, y, 0, n)) return 'shift' as const;
    }
}
export function inspectPair(a: CommerceInspection, b: CommerceInspection, exempt: boolean) {
  if (exempt) return a.final.digest === b.final.digest ? { final: 'exact' as const } : {}; // identical files still merit review
  const final = comparePhotos(a.final, b.final);
  const unchanged = a.final.digest === a.source.digest && b.final.digest === b.source.digest;
  return { source: unchanged ? final : comparePhotos(a.source, b.source), final };
}
