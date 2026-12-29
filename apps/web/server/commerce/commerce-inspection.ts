import { alignedMarks } from '../images/aligned-marks';
import { photoGeometry } from '../images/photo-geometry';
import { createHash } from 'node:crypto';
import type { PictureSketch } from '@zimage/domain';
import type { RasterPixels } from '../images/raster-codecs.mjs';

export function pictureSketch({ data, width, height }: RasterPixels): PictureSketch {
  const digest = createHash('sha256')
    .update(width + 'x' + height + '|')
    .update(data)
    .digest('hex');
  const luma = (x: number, y: number) => {
    const at = 4 * (Math.floor(x * width) + width * Math.floor(y * height));
    const a = data[at + 3]! / 255;
    return ((54 * data[at]! + 183 * data[at + 1]! + 19 * data[at + 2]!) * a) / 256 + (1 - a) * 255;
  };
  const nibble = (v: number) => Math.max(0, Math.min(15, Math.round(v / (20 * 64)) + 8)).toString(16);
  let structure = '',
    texture = '',
    chroma = '';
  for (let by = 0; by < 8; by++)
    for (let bx = 0; bx < 8; bx++) {
      let sum = 0,
        squares = 0,
        rg = 0,
        bg = 0;
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 8; i++) {
          const x = (8 * bx + i + 0.5) / 64,
            y = (8 * by + j + 0.5) / 64;
          const at = 4 * (Math.floor(x * width) + width * Math.floor(y * height));
          const opacity = data[at + 3]! / 255;
          rg += (data[at]! - data[at + 1]!) * opacity;
          bg += (data[at + 2]! - data[at + 1]!) * opacity;
          const v = luma(x, y);
          sum += v;
          squares += v * v;
        }
      chroma += nibble(rg) + nibble(bg);
      const mean = sum / 64;
      structure += Math.round(mean).toString(16).padStart(2, '0');
      texture += Math.min(15, Math.round(Math.sqrt(Math.max(0, squares / 64 - mean * mean)) / 5)).toString(
        16,
      );
    }
  const edges: PictureSketch['edges'] = [];
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const horizontal = side === 'top' || side === 'bottom';
    const reverse = side === 'bottom' || side === 'right';
    if (
      crossesFrame((along, depth) => {
        const x = (along + 0.5) / 128,
          y = ((reverse ? 127 - depth : depth) + 0.5) / 128;
        return horizontal ? luma(x, y) : luma(y, x);
      }, horizontal)
    )
      edges.push(side);
  }
  const map = Float32Array.from({ length: 80 * 80 }, (_, i) =>
    luma(((i % 80) + 0.5) / 80, (Math.floor(i / 80) + 0.5) / 80),
  );
  const { axis, busy } = photoGeometry(map, width, height);
  return {
    digest,
    marks: alignedMarks({ data, width, height }),
    structure,
    texture,
    chroma,
    edges,
    axis: busy || axis === 'balanced' ? undefined : axis,
  };
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid]! : (values[mid]! + values[mid - 1]!) / 2;
}
const average = (r: number[]) => r.reduce((n, v) => n + v, 0) / r.length;

// A horizon, a corner, or isolated foliage is not evidence of a cut.
// Seek a coherent region bounded by opposite edges that persist towards
// the interior. This is conservative and cannot certify subject integrity.
function crossesFrame(sample: (along: number, depth: number) => number, horizontal: boolean) {
  const rows = [0, 4, 9, 14].map((depth) =>
    Array.from(
      { length: 128 },
      (_, i) => (sample(i, depth) + sample(i, depth + 1) + sample(i, depth + 2)) / 3,
    ),
  );
  const gradients = rows.map((row) =>
    row.map((_, i) =>
      i < 5 || i > 123 ? 0 : average(row.slice(i + 1, i + 5)) - average(row.slice(i - 5, i - 1)),
    ),
  );
  const first = gradients[0]!.map(Math.abs);
  const peaks = first.flatMap((v, i) => {
    if (i < 8 || i >= 120 || v < (horizontal ? 58 : 75)) return [];
    const nearby = first.slice(i - 4, i + 5);
    return nearby.indexOf(Math.max(...nearby)) === 4 ? [i] : [];
  });
  const persists = (i: number, sign: number) =>
    gradients.filter((line, k) => {
      const radius = 1 + 2 * k;
      return line.slice(i - radius, i + radius + 1).some((x) => sign * x >= 24);
    }).length >= 3;
  for (const i of peaks)
    for (const j of peaks) {
      if (j - i < 14 || j - i > 82 || Math.abs(i + j - 128) >= 72) continue;
      const sign = Math.sign(gradients[0]![i]!);
      if (sign * gradients[0]![j]! >= 0 || !persists(i, sign) || !persists(j, -sign)) continue;
      const middle = rows[0]!.slice(i + 3, j - 3);
      const mean = average(middle);
      if (average(middle.map((v) => (v - mean) ** 2)) >= (horizontal ? 40 : 24) ** 2) continue;
      const contrast = rows.slice(0, 3).map((row) => {
        const inside = median(row.slice(i + 3, j - 3));
        return Math.min(
          sign * (inside - median(row.slice(Math.max(0, i - 12), i - 2))),
          sign * (inside - median(row.slice(j + 2, j + 12))),
        );
      });
      if (median(contrast) >= 41) return true;
    }
  return false;
}
