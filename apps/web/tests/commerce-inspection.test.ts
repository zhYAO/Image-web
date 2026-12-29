import { it, expect, describe } from 'vitest';
import { pictureSketch } from '@/server/commerce/commerce-inspection';
import { checkMarks, comparePhotos, inspectPair, decodeInspection } from '@zimage/domain';
import { whiteRaster } from '@/server/images/raster-engine';
import { renderCommerceImage } from '@/server/commerce/commerce-export';
import { writeRaster } from '@/server/images/raster-engine';

function sample(mirror = false, light = 0, touch = false) {
  const r = whiteRaster(180, 210);
  for (let y = 0; y < 210; y++)
    for (let x = 0; x < 180; x++) {
      const side = mirror ? 179 - x : x;
      const fg = side > 40 && side < 99 && y >= (touch ? 0 : 25) && y < 182;
      const value = Math.min(255, (fg ? 50 : 185) + side / 5 + light);
      r.data.set([value, value + 5, value, 255], (y * 180 + x) * 4);
    }
  return r;
}
describe('paid images are reviewed independently of settlement', () => {
  it('checks decoded pixels, color-independent scene structure, mirrors and edge cuts', () => {
    const a = pictureSketch(sample()),
      b = pictureSketch(sample(false, 10)),
      c = pictureSketch(sample(true));
    expect(comparePhotos(a, pictureSketch(sample()))).toBe('exact');
    expect(comparePhotos(a, b)).toBe('similar');
    expect(comparePhotos(a, c)).toBe('mirror');
    expect(a.edges).toEqual([]);
    expect(pictureSketch(sample(false, 0, true)).edges).toContain('top');
    expect(comparePhotos(a, pictureSketch(whiteRaster(180, 210)))).toBeUndefined();
  });
  it('flags a moved focal point against the same background without ignoring a change of lighting', () => {
    const stage = (dx: number, dy: number, warm = false) => {
      const r = whiteRaster(160, 160);
      for (let y = 0; y < 160; y++)
        for (let x = 0; x < 160; x++) {
          const u = x - dx,
            v = y - dy;
          const bottle = u >= 46 && u < 79 && v >= 39 && v < 115;
          const ground = 220 + Math.floor((x + y) / 16);
          r.data.set(
            bottle ? [20, 60, 120, 255] : warm ? [250, 170, 120, 255] : [ground, ground, ground, 255],
            (y * 160 + x) * 4,
          );
        }
      return pictureSketch(r);
    };
    const initial = stage(0, 0);
    expect(comparePhotos(initial, stage(20, 0))).toBe('shift');
    expect(comparePhotos(stage(0, 20), initial)).toBe('shift');
    expect(comparePhotos(initial, stage(20, 0, true))).toBeUndefined();
  });
  it('does not treat a horizon or a single architectural corner as a cropped object', () => {
    const r = whiteRaster(192, 192);
    for (let y = 0; y < 192; y++)
      for (let x = 0; x < 192; x++) {
        const v = (x > 105 ? 95 : 0) + (y > 80 ? 76 : 0) + 40;
        r.data.set([v, v, v, 255], (y * 192 + x) * 4);
      }
    expect(pictureSketch(r).edges).toEqual([]);
    for (let y = 45; y < 140; y++)
      for (let x = 0; x < 55; x++) {
        r.data.set([250, 250, 250, 255], (y * 192 + x) * 4);
      }
    expect(pictureSketch(r).edges).toEqual(['left']);
  });
  it('distinguishes the surrounding palette from the subject and accepts earlier sketches', () => {
    const product = (sky: boolean) => {
      const p = sample();
      for (let off = 0; off < p.data.length; off += 4) {
        const v = p.data[off]!;
        if (v > 125) p.data.set(sky ? [v - 75, v + 10, 255] : [255, v - 12, v - 85], off);
      }
      return pictureSketch(p);
    };
    const warm = product(false),
      cool = product(true);
    expect(comparePhotos(warm, cool)).toBeUndefined();
    const legacy = { ...warm, chroma: undefined };
    expect(comparePhotos(legacy, { ...warm, digest: 'f'.repeat(64) })).toBe('similar');
  });
  it('reports raw and final size separately, keeps exempt and explicitly paired outputs out of the creative pool', async () => {
    const bytes = await writeRaster(sample(), 'png');
    const target = { width: 180, height: 100 };
    const exportOne = (fit: 'cover' | 'contain') =>
      renderCommerceImage(
        bytes,
        'png',
        target,
        undefined,
        undefined,
        fit === 'contain' ? { fit } : { fit, x: 0.5, y: 0.5 },
        undefined,
        true,
      );
    const full = (await exportOne('contain')).inspection!,
      cropped = (await exportOne('cover')).inspection!;
    expect(full.source.digest).toBe(cropped.source.digest);
    expect(full.final.digest).not.toBe(cropped.final.digest);
    expect(full.final.edges).toEqual([]);
    expect(cropped.final.edges).toContain('top');
    expect(decodeInspection(JSON.stringify(full))).toEqual(full);
    expect(decodeInspection('bad')).toBeUndefined();
    expect(JSON.stringify(full).length).toBeLessThan(1600);
    expect(inspectPair(full, cropped, false)).toMatchObject({ source: 'exact' });
    expect(inspectPair(full, cropped, true)).toEqual({});
    expect(inspectPair(full, full, true)).toMatchObject({ final: 'exact' });
  });
});

it('uses the uploaded image as the source of an advisory, never guesses from the framed result', () => {
  expect(checkMarks(7, 6)).toMatch(/原片.*7.*生成原画.*6.*核对/);
  expect(checkMarks(8)).toContain('未辨清');
  expect(checkMarks(undefined, 6)).toBeUndefined();
  expect(checkMarks(6, 6)).toBeUndefined();
});
