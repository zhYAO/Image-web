import { productRegionSchema, type CommerceGateway, type ProductRegion } from '@zimage/domain';
import { withReferenceImage } from '@/gateways/reference-upload-file';
import { encodeCanvas, originalBlob } from './sizing';

/** The same upright coordinate system as the photograph shown in the editor.
 * Round the two boundaries separately, so the last pixel is never read twice. */
export function detailPixels(region: ProductRegion, width: number, height: number) {
  const selected = productRegionSchema.safeParse(region);
  if (!selected.success || ![width, height].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error('请在照片内重新框选。');
  const b = selected.data;
  const x = Math.round(b.x * width),
    y = Math.round(b.y * height);
  const w = Math.min(width, Math.round((b.x + b.w) * width)) - x;
  const h = Math.min(height, Math.round((b.y + b.h) * height)) - y;
  if (!w || !h) throw Error('选区过小，请放大选区。');
  if (w * h > 16_000_000) throw Error('选区过大，请缩小到需要核对的局部。');
  return { x, y, w, h };
}

export async function garmentDetail(gateway: CommerceGateway, id: string, box: ProductRegion) {
  const blob = await originalBlob(gateway, id);
  return withReferenceImage(
    new File([blob], 'original', { type: blob.type }),
    async (image, width, height) => {
      const { x, y, w, h } = detailPixels(box, width, height);
      const canvas = document.createElement('canvas');
      try {
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw Error('浏览器无法处理此选区，请缩小范围。');
        ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
        const copy = await encodeCanvas(canvas);
        if (!copy.size || copy.type !== 'image/png') throw Error('无法保存此选区，请重试。');
        return new File([copy], '实拍局部.png', { type: copy.type });
      } finally {
        canvas.width = canvas.height = 0;
      }
    },
  );
}

export type DetailSize = { width: number; height: number };

// Work against rounded upright pixel boundaries, not preview percentages.
// No part of the marked detail may be sacrificed to satisfy the target ratio.
export function fitDetailRegion(box: ProductRegion, { width, height }: DetailSize, ratio: string) {
  const match = /^([1-9]\d?):([1-9]\d?)$/.exec(ratio);
  if (!match) return;
  let pixels: ReturnType<typeof detailPixels>;
  try {
    pixels = detailPixels(box, width, height);
  } catch {
    return;
  }
  const { x, y, w, h } = pixels;
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const a = Number(match[1]),
    b = Number(match[2]);
  if (w * b === h * a) return;
  const divisor = gcd(a, b),
    u = a / divisor,
    v = b / divisor;
  const n = Math.ceil(Math.max(w / u, h / v, (0.03 * width) / u, (0.03 * height) / v));
  const cropW = n * u,
    cropH = n * v;
  if (cropW > width || cropH > height || cropW * cropH > 16_000_000 || (cropW === width && cropH === height))
    return;
  const place = (pos: number, length: number, expanded: number, bound: number) =>
    Math.max(0, Math.min(pos - Math.floor((expanded - length) / 2), bound - expanded));
  return {
    x: place(x, w, cropW, width) / width,
    y: place(y, h, cropH, height) / height,
    w: cropW / width,
    h: cropH / height,
  };
}

export function moveDetailRegion(
  box: ProductRegion,
  { width, height }: DetailSize,
  dx: number,
  dy: number,
): ProductRegion {
  if (![dx, dy, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return box;
  const shift = (start: number, length: number, delta: number, bound: number) => {
    const origin = Math.round(start * bound);
    const count = Math.round((start + length) * bound) - origin;
    const next = Math.max(0, Math.min(bound - count, origin + Math.round(delta)));
    if (origin === next) return [start, length] as const;
    if (count / bound >= 0.03) return [next / bound, count / bound] as const;
    // At 3%, integer width may be slightly smaller than the schema allows.
    // Split the fraction between the two edges. An exact half pixel can
    // make the outermost placement impossible, so use the next pixel in.
    const min = 0.03;
    if (next === 0 && Math.round(bound * min) === count) return [0, min] as const;
    if (next === bound - count && Math.round(bound * (1 - min)) === next) return [1 - min, min] as const;
    const left = Math.max(1, Math.min(bound - count - 1, next));
    return [(left - (bound * min - count) / 2) / bound, min] as const;
  };
  const [x, w] = shift(box.x, box.w, dx, width),
    [y, h] = shift(box.y, box.h, dy, height);
  return { x, y, w, h };
}
