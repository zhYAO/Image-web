import type { RasterPixels } from './raster-codecs.mjs';

type Dot = { x: number; y: number; area: number };

// Photometric cue only. Neither marks on a print nor shadows imply the
// presence of physical holes or fasteners. Ignore clipped regions, large
// textures and multiple lines instead of returning the strongest cluster.
function dots(luma: Uint8Array, w: number, h: number) {
  const mask = new Uint8Array(w * h);
  const diagonals = [8, 8 * w, 6 * w + 6, 6 * w - 6];
  for (let y = 8; y < h - 8; y++)
    for (let x = 8; x < w - 8; x++) {
      const k = y * w + x;
      const v = luma[k]! + 14;
      let count = 0;
      for (const d of diagonals) if (luma[k - d]! > v && luma[k + d]! > v) count++;
      if (count >= 3) mask[k] = 1;
    }
  const stack: number[] = [];
  const found: Dot[] = [];
  const steps = [w, -w, 1, -1];
  for (let k = 0; k < mask.length; k++) {
    if (!mask[k]) continue;
    stack.push(k);
    mask[k] = 0;
    let x = 0,
      y = 0,
      area = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0;
    while (stack.length) {
      const u = stack.pop()!;
      const a = u % w,
        b = (u - a) / w;
      minX = Math.min(minX, a);
      maxX = Math.max(maxX, a);
      minY = Math.min(minY, b);
      maxY = Math.max(maxY, b);
      area++;
      x += a;
      y += b;
      for (const s of steps)
        if (mask[u + s]) {
          stack.push(u + s);
          mask[u + s] = 0;
        }
    }
    const dx = maxX - minX + 1,
      dy = maxY - minY + 1;
    if (
      area < 12 ||
      Math.max(dx, dy) > 16 ||
      Math.max(dx, dy) > 1.9 * Math.min(dx, dy) ||
      area < dx * dy * 0.47
    )
      continue;
    found.push({ x: x / area, y: y / area, area });
    if (found.length > 48) return [];
  }
  return found;
}
function singleLine(points: Dot[]) {
  let evidence: Dot[] | undefined;
  for (const p of points)
    for (const q of points) {
      const dx = q.x - p.x,
        dy = q.y - p.y;
      if (dx < 0 || (!dx && dy <= 0)) continue;
      const step = Math.hypot(dx, dy);
      if (step < Math.max(11, Math.sqrt(p.area) * 1.75) || step > 72) continue;
      const line: Dot[] = [];
      for (const r of points) {
        if (r.area > 2 * p.area || r.area < 0.5 * p.area) continue;
        if (Math.abs((r.x - p.x) * dy - (r.y - p.y) * dx) / step <= 2.1) line.push(r);
      }
      if (line.length < 5) continue;
      line.sort((a, b) => (a.x - b.x) * dx + (a.y - b.y) * dy);
      const gap = (u: Dot, v: Dot) => Math.hypot(u.x - v.x, u.y - v.y);
      if (gap(line[0]!, line[1]!) > step * 4) line.shift();
      if (gap(line.at(-1)!, line.at(-2)!) > step * 4) line.pop();
      if (line.length < 5) continue;
      const a = line[0]!,
        b = line.at(-1)!;
      const pitch = Math.hypot(b.x - a.x, b.y - a.y) / (line.length - 1);
      if (
        line.some(
          (v, i) =>
            i &&
            (Math.abs(gap(v, line[i - 1]!) - pitch) > pitch * 0.14 ||
              Math.abs(gap(v, a) - pitch * i) > pitch * 0.14),
        )
      )
        continue;
      const sizes = line.map((v) => v.area);
      if (Math.max(...sizes) > Math.min(...sizes) * 1.85) continue;
      if (pitch < Math.max(11, Math.sqrt(p.area) * 1.75) || pitch > 72 || line.length > 16) return;
      if (evidence) {
        if (line.every((v) => evidence!.includes(v))) continue;
        if (!evidence.every((v) => line.includes(v))) return;
      }
      evidence = line;
    }
  return evidence?.length;
}

export function alignedMarks({ width, height, data }: RasterPixels) {
  const scale = Math.min(1, 832 / Math.max(width, height));
  const w = Math.floor(width * scale),
    h = Math.floor(height * scale);
  if (Math.min(w, h) < 160) return;
  const luma = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const off = 4 * (Math.floor((x + 0.5) / scale) + width * Math.floor((y + 0.5) / scale));
      const alpha = data[off + 3]! / 255;
      luma[y * w + x] =
        ((54 * data[off]! + 183 * data[off + 1]! + 19 * data[off + 2]!) * alpha) / 256 + (1 - alpha) * 255;
    }
  return singleLine(dots(luma, w, h));
}
