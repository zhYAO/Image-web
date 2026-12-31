import { describe, expect, it } from 'vitest';
import { decodeRaster } from '@/server/images/raster-engine';
import {
  renderCommerceImage,
  prepareStitchSource,
  stitchCommerceImages,
} from '@/server/commerce/commerce-export';
import { solid, exifJpeg } from './raster-fixture';
import { commerceDownloadSchema, commerceFrameSchema } from '@zimage/domain';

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

describe('white apparel macro margins', () => {
  const inspect = async (bytes: Uint8Array, width: number, height: number) => {
    const target = { width, height };
    const guarded = { fit: 'contain', protectDetailEdges: true } as const;
    const plain = await renderCommerceImage(bytes, 'png', target, undefined, undefined, { fit: 'contain' });
    const next = await renderCommerceImage(bytes, 'png', target, undefined, undefined, guarded);
    const stitched = await stitchCommerceImages(
      [{ name: 'detail.png', ...prepareStitchSource(bytes, target, undefined, guarded) }],
      'png',
    );
    const data = async (image: Uint8Array) => (await decodeRaster(image)).pixels.data;
    const current = await data(next.bytes);
    if (!current.some((v, i) => i % 4 === 3 && v < 255))
      expect(Buffer.compare(Buffer.from(await data(stitched)), Buffer.from(current))).toBe(0);
    return { old: await data(plain.bytes), current };
  };

  it.each([true, false])(
    'keeps a stray thread without spreading it into a white triangle, vertical gap %s',
    async (vertical) => {
      const src = await solid(200, 200, '#ffffff', [
        [99, 0, 1, 200, '#000000'],
        [0, 99, 200, 1, '#000000'],
      ]);
      const width = vertical ? 223 : 200,
        height = vertical ? 200 : 223;
      const { old, current } = await inspect(src, width, height);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const i = 4 * (y * width + x);
          const pos = vertical ? x : y;
          if (pos < 11 || pos >= 211) expect(current[i]).toBe(255);
          else if (current[i] !== old[i]) throw Error('the garment itself changed');
        }
      expect(old[4 * (vertical ? 99 * width + 211 : 211 * width + 99)]).toBeLessThan(255);
      expect(current[4 * (vertical ? 99 * width + 210 : 210 * width + 99)]).toBe(0);
    },
  );

  it.each(['#f1f1f1', '#fff2fe', '#121212'])(
    'does not turn a garment boundary on %s into a second sleeve',
    async (tone) => {
      const source = await solid(100, 200, tone, [[50, 90, 50, 110, '#814926']]);
      const { old, current } = await inspect(source, 126, 200);
      const at = (x: number, y: number) => 4 * (126 * y + x);
      expect(current[at(112, 92)]).toBe(129);
      expect(old[at(113, 92)]).toBe(129);
      expect(current[at(113, 92)]).toBe(255);
      expect(current[at(125, 88)]).toBe(255);
      expect(current[at(0, 90)]).toBe(old[at(0, 90)]);
    },
  );
  it('looks across a short antialiasing ramp and avoids blurring repetitive detail', async () => {
    const bytes = await solid(100, 200, '#ffffff', [
      [0, 99, 100, 1, '#f6f6f6'],
      [0, 100, 100, 1, '#ededed'],
      [0, 101, 100, 1, '#e4e4e4'],
      [0, 102, 100, 98, '#dbdbdb'],
    ]);
    const { current } = await inspect(bytes, 126, 200);
    expect(current[4 * (126 * 105 + 2)]).toBe(255);
    expect(current[4 * (126 * 105 + 13)]).toBe(219);
    const weave = await solid(
      100,
      200,
      '#ab9066',
      Array.from({ length: 50 }, (_, i) => [0, i * 4, 100, 1, '#dfceba']),
    );
    expect((await inspect(weave, 126, 200)).current[0]).toBe(255);
  });
  it('retains smooth, tinted and transparent surfaces and keeps the flag off the wire', async () => {
    const sources = [
      await solid(100, 200, '#555555', [[0, 90, 100, 5, '#575757']]),
      await solid(100, 200, '#fff2fe', [[0, 90, 100, 1, '#fff3fe']]),
      await solid(100, 200, '#ffffff', [[0, 90, 100, 1, '#110000']], 0),
    ];
    for (const bytes of sources) {
      const { old, current } = await inspect(bytes, 126, 200);
      expect(Buffer.compare(Buffer.from(old), Buffer.from(current))).toBe(0);
    }
    expect(commerceFrameSchema.safeParse({ fit: 'contain', protectDetailEdges: true }).success).toBe(false);
  });
});

it('uses the same matte on both sides of a person, retaining the entire garment and alpha', async () => {
  const target = { width: 210, height: 280 };
  const frame = { fit: 'contain', portraitMatte: true } as const;
  for (const alpha of [255, 0]) {
    const source = await solid(
      180,
      280,
      '#ddddee',
      [
        [175, 210, 5, 60, '#aa0022'],
        [50, 0, 60, 6, '#884444'],
        [30, 275, 120, 5, '#cc0033'],
      ],
      alpha,
    );
    const { pixels } = await decodeRaster(
      (await renderCommerceImage(source, 'png', target, undefined, undefined, frame)).bytes,
    );
    const at = (x: number, y: number) =>
      Array.from(pixels.data.slice((210 * y + x) * 4, (210 * y + x) * 4 + 4));
    expect(at(0, 0)[3]).toBe(alpha);
    for (const y of [0, 60, 216, 250, 279]) {
      expect(at(0, y)).toEqual(at(209, y));
      expect(at(0, y)).toEqual(at(0, 0));
    }
    expect(at(90, 0)).toEqual([136, 68, 68, 255]);
    expect(at(90, 279)).toEqual([204, 0, 51, 255]);
    expect(at(194, 222)).toEqual([170, 0, 34, 255]);
  }
  expect(commerceFrameSchema.safeParse(frame).success).toBe(false);
});
