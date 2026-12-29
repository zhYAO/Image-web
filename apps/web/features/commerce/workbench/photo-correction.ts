import { withReferenceImage } from '@/gateways/reference-upload-file';
import { encodeCanvas } from './sizing';

export type Correction = { angle: number; exposure: number; padding: number };
export const resetCorrection: Correction = { angle: 0, exposure: 0, padding: 0 };
export function correctionBox(w: number, h: number, { angle, exposure, padding }: Correction) {
  if (
    ![w, h].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![angle, exposure, padding].every(Number.isFinite) ||
    Math.abs(angle) > 8 ||
    Math.abs(exposure) > 0.5 ||
    padding < 0 ||
    padding > 12
  )
    throw Error('校正参数无效，请重置。');
  const radians = (angle * Math.PI) / 180;
  const c = Math.abs(Math.cos(radians)),
    s = Math.abs(Math.sin(radians));
  const border = 2 * Math.round((Math.min(w, h) * padding) / 100);
  const width = Math.ceil(w * c + h * s) + border,
    height = Math.ceil(h * c + w * s) + border;
  if (Math.max(w, h, width, height) > 8192 || width * height > 24_000_000)
    throw Error('校正后的尺寸过大，请减少旋转或留白。单边最多 8192 像素，合计最多 2400 万像素。');
  return { width, height, radians };
}

// Linear-light lift with a shoulder at white, so highlights roll off
// instead of clipping. A fully transparent pixel has no visible tone.
export function tone(data: Uint8ClampedArray, exposure: number) {
  if (!exposure) return;
  const gain = 2 ** exposure;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const encoded = i / 255;
    const linear = encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
    const lifted = (linear * gain) / (1 + (gain - 1) * linear);
    lut[i] = 255 * (lifted <= 0.0031308 ? lifted * 12.92 : 1.055 * lifted ** (1 / 2.4) - 0.055);
  }
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3]) {
      data[i] = lut[data[i]!]!;
      data[i + 1] = lut[data[i + 1]!]!;
      data[i + 2] = lut[data[i + 2]!]!;
    }
}
function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('浏览器暂时无法处理此图片，请重试。');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}
export async function correctionSource(blob: Blob) {
  const file = new File([blob], '实拍原片', { type: blob.type });
  return withReferenceImage(file, (image, width, height) => {
    correctionBox(width, height, resetCorrection);
    const preview = document.createElement('canvas');
    const ratio = Math.min(1, 1200 / Math.max(width, height));
    preview.width = Math.max(1, Math.round(width * ratio));
    preview.height = Math.max(1, Math.round(height * ratio));
    context(preview).drawImage(image, 0, 0, preview.width, preview.height);
    return { file, preview, width, height };
  });
}
function draw(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource,
  w: number,
  h: number,
  change: Correction,
  limit = Infinity,
) {
  const box = correctionBox(w, h, change);
  const scale = Math.min(1, limit / Math.max(box.width, box.height));
  canvas.width = Math.ceil(box.width * scale);
  canvas.height = Math.ceil(box.height * scale);
  const ctx = context(canvas);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(box.radians);
  ctx.scale(scale, scale);
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  if (change.exposure) {
    // Limit peak memory, especially on mobile devices.
    for (let y = 0; y < canvas.height; y += 256) {
      const stripe = ctx.getImageData(0, y, canvas.width, Math.min(256, canvas.height - y));
      tone(stripe.data, change.exposure);
      ctx.putImageData(stripe, 0, y);
    }
  }
  return box;
}
export function previewCorrection(
  canvas: HTMLCanvasElement,
  source: Awaited<ReturnType<typeof correctionSource>>,
  change: Correction,
) {
  return draw(canvas, source.preview, source.width, source.height, change, 1200);
}
export async function correctedCopy(file: File, change: Correction) {
  return withReferenceImage(file, async (image, width, height) => {
    const canvas = document.createElement('canvas');
    try {
      draw(canvas, image, width, height, change);
      const blob = await encodeCanvas(canvas);
      if (!blob.size || blob.type !== 'image/png') throw Error('导出失败，请减少校正幅度。');
      return blob;
    } finally {
      canvas.width = canvas.height = 0;
    }
  });
}
