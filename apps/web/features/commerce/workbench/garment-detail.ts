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
