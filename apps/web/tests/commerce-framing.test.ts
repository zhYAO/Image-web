import { describe, expect, it } from 'vitest';
import { decodeRaster } from '@/server/images/raster-engine';
import {
  renderCommerceImage,
  prepareStitchSource,
  stitchCommerceImages,
} from '@/server/commerce/commerce-export';
import { solid, exifJpeg } from './raster-fixture';
import { commerceDownloadSchema } from '@zimage/domain';

describe('original canvas protection', () => {
  it.each([
    [1464, 600],
    [600, 450],
    [970, 600],
    [300, 400],
    [450, 800],
    [800, 450],
    [400, 300],
    [400, 400],
  ])('preserves all four landmarks at %d x %d and shares framing with the strip', async (width, height) => {
    const source = await solid(300, 200, '#aaaaaa', [
      [0, 0, 20, 20, '#ff0000'],
      [280, 0, 20, 20, '#00ff00'],
      [0, 180, 20, 20, '#0000ff'],
      [280, 180, 20, 20, '#000000'],
    ]);
    const target = { width, height };
    const frame = { fit: 'contain' } as const;
    const single = await renderCommerceImage(source, 'png', target, undefined, undefined, frame);
    const strip = await stitchCommerceImages(
      [{ ...prepareStitchSource(source, target, undefined, frame), name: '03' }],
      'png',
    );
    const pixels = (await decodeRaster(single.bytes)).pixels;
    expect(pixels).toMatchObject({ width, height });
    const scale = Math.min(width / 300, height / 200);
    const color = (x: number, y: number) => {
      const i =
        4 * (Math.round(height / 2 + (y - 100) * scale) * width + Math.round(width / 2 + (x - 150) * scale));
      return Array.from(pixels.data.slice(i, i + 3));
    };
    expect(color(10, 10)).toEqual([255, 0, 0]);
    expect(color(290, 10)).toEqual([0, 255, 0]);
    expect(color(10, 190)).toEqual([0, 0, 255]);
    expect(color(290, 190)).toEqual([0, 0, 0]);
    expect(
      Buffer.compare(Buffer.from((await decodeRaster(strip)).pixels.data), Buffer.from(pixels.data)),
    ).toBe(0);
  });
  it('orients EXIF before framing, preserves transparency, and leaves opt-in cover intact', async () => {
    const source = await solid(150, 100, '#112233', [[0, 0, 30, 100, '#ff0000']], 0);
    const target = { width: 100, height: 100 };
    const safe = await renderCommerceImage(source, 'png', target, undefined, undefined, { fit: 'contain' });
    expect((await decodeRaster(safe.bytes)).pixels.data[3]).toBe(0);
    const jpg = await exifJpeg(source, 6);
    const sample = async (y: number) => {
      const out = await renderCommerceImage(jpg, 'png', target, undefined, undefined, {
        fit: 'cover',
        x: 0.5,
        y,
      });
      return (await decodeRaster(out.bytes)).pixels.data[0]!;
    };
    expect(await sample(0)).toBeGreaterThan(200);
    expect(await sample(1)).toBeLessThan(60);
  });
  it('binds a framing choice to one selected slot and rejects ambiguous or unbounded inputs', () => {
    const id = crypto.randomUUID(),
      input = {
        requestId: id,
        revision: 1,
        selections: [{ slotId: id, generationId: id }],
        mode: 'proof',
        format: 'png',
      };
    expect(commerceDownloadSchema.safeParse(input).success).toBe(true);
    for (const frame of [{ fit: 'cover', x: 2, y: 0 }, { fit: 'contain', x: 0 }, { fit: 'stretch' }])
      expect(commerceDownloadSchema.safeParse({ ...input, frames: { [id]: frame } }).success).toBe(false);
    expect(
      commerceDownloadSchema.safeParse({
        ...input,
        mode: 'zip',
        selections: [...input.selections, ...input.selections],
      }).success,
    ).toBe(false);
  });
});

it('fills a small fabric gutter without blurring a second edge, never trims an extreme ratio or transparent design', async () => {
  const source = await solid(200, 300, '#aaaaaa', [
    [0, 0, 200, 16, '#ff0000'],
    [0, 284, 200, 16, '#00ff00'],
  ]);
  const render = (
    bytes: Uint8Array,
    target: { width: number; height: number },
    frame: import('@zimage/domain').CommerceFrame,
  ) => renderCommerceImage(bytes, 'png', target, undefined, undefined, frame);
  const detail = { fit: 'detail' } as const;
  const cut = await render(source, { width: 150, height: 200 }, detail);
  const center = await render(source, { width: 150, height: 200 }, { fit: 'cover', x: 0.5, y: 0.5 });
  expect(Buffer.compare(cut.bytes, center.bytes)).toBe(0);
  const wide = { width: 300, height: 100 };
  const transparent = await solid(200, 300, '#aaaaaa', [[0, 0, 140, 16, '#ff0000']], 0);
  for (const [bytes, target] of [
    [source, wide],
    // 21 rows on a 180 px scaled height would put 11/180 (>6%) on one edge.
    [source, { width: 120, height: 159 }],
    [transparent, { width: 150, height: 200 }],
  ] as const) {
    const safe = await render(bytes, target, { fit: 'contain' });
    expect(Buffer.compare((await render(bytes, target, detail)).bytes, safe.bytes)).toBe(0);
  }
});
