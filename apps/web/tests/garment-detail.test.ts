import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detailPixels,
  garmentDetail,
  fitDetailRegion,
  moveDetailRegion,
} from '@/features/commerce/workbench/garment-detail';
import * as files from '@/features/commerce/workbench/sizing';
import { createTestGateway } from './workspace-test-fixtures';
import { referencePng, stubReferenceBitmap } from './reference-file-fixtures';

const box = { x: 0.25, y: 0.4, w: 0.4, h: 0.55 };
const gateway = createTestGateway().commerce;
let bitmap: ReturnType<typeof stubReferenceBitmap>;
const draw = vi.fn();
beforeEach(() => {
  bitmap = stubReferenceBitmap();
  bitmap.decode.mockResolvedValue({ width: 1000, height: 1500, close: bitmap.close });
  vi.spyOn(files, 'originalBlob').mockResolvedValue(new Blob([referencePng], { type: 'image/png' }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: draw,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((fn) =>
    fn(new Blob([referencePng], { type: 'image/png' })),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  draw.mockClear();
});
describe('real garment details', () => {
  it('reads only one upright source, crops the specified pixels at native resolution and releases it', async () => {
    const file = await garmentDetail(gateway, 'source', box);
    expect(files.originalBlob).toHaveBeenCalledWith(gateway, 'source');
    expect(draw).toHaveBeenCalledWith(expect.anything(), 250, 600, 400, 825, 0, 0, 400, 825);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(file.type).toBe('image/png');
  });
  it('clips roundoff at the bottom right and refuses out-of-bounds selection, excessive allocation or invented pixels', () => {
    expect(detailPixels({ x: 0.888, y: 0.797, w: 0.112, h: 0.203 }, 1001, 999)).toEqual({
      x: 889,
      y: 796,
      w: 112,
      h: 203,
    });
    expect(() => detailPixels({ ...box, x: 0.99 }, 100, 100)).toThrow();
    expect(() => detailPixels({ ...box, h: NaN }, 100, 100)).toThrow();
    expect(() => detailPixels({ x: 0.1, y: 0.2, w: 0.03, h: 0.1 }, 15, 10)).toThrow();
    expect(() => detailPixels({ x: 0, y: 0, w: 0.99, h: 0.99 }, 6000, 6000)).toThrow();
  });
  it('never substitutes a thumbnail for a missing source, and releases the decoder if encoding fails', async () => {
    vi.mocked(files.originalBlob).mockRejectedValueOnce(Error('原图过期'));
    await expect(garmentDetail(gateway, 'old', box)).rejects.toThrow('原图过期');
    expect(bitmap.decode).not.toHaveBeenCalled();
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementationOnce((fn) => fn(null));
    await expect(garmentDetail(gateway, 'original', box)).rejects.toThrow('图片导出失败');
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});

describe('camera bounds on the actual upright pixels', () => {
  it('keeps every selected pixel, centers the extra space and shifts it inside the closest edge', () => {
    const size = { width: 1000, height: 1500 };
    const a = { x: 0.72, y: 0.03, w: 0.28, h: 0.4 };
    const result = fitDetailRegion(a, size, '3:4')!;
    expect(detailPixels(result, 1000, 1500)).toEqual({ x: 550, y: 45, w: 450, h: 600 });
    expect(a.x).toBe(0.72);
    expect(fitDetailRegion(result, size, '3:4')).toBeUndefined();
    const pocket = fitDetailRegion(
      { x: 0.23, y: 0.26, w: 0.24, h: 0.28 },
      { width: 1024, height: 1024 },
      '3:4',
    )!;
    expect(detailPixels(pocket, 1024, 1024)).toEqual({ x: 236, y: 246, w: 246, h: 328 });
  });
  it('does not substitute a clipped, tiny or oversized crop when the requested ratio cannot fit', () => {
    const size = { width: 1000, height: 1500 };
    for (const ratio of ['1:0', 'unknown', '-1:1', '0:2', '1:2:3', '21:9'])
      expect(fitDetailRegion(box, size, ratio)).toBeUndefined();
    expect(fitDetailRegion(box, { width: 0, height: 1500 }, '3:4')).toBeUndefined();
    expect(fitDetailRegion(box, { width: 6000, height: 6000 }, '16:9')).toBeUndefined();
    expect(fitDetailRegion({ x: 0, y: 0, w: 0.01, h: 0.4 }, size, '3:4')).toBeUndefined();
  });
  it('holds position, dimensions and coverage for odd sizes, corners, narrow boxes and a second fit', () => {
    for (const [width, height] of [
      [173, 237],
      [1791, 1009],
      [959, 1281],
      [3011, 3001],
    ] as const) {
      for (const [a, b] of [
        [1, 1],
        [3, 4],
        [4, 3],
        [9, 16],
        [21, 9],
      ] as const) {
        for (const x of [0, 0.24, 0.69, 0.91])
          for (const y of [0, 0.03, 0.57, 0.9]) {
            const current = { x, y, w: 0.09, h: 0.1 };
            const r = fitDetailRegion(current, { width, height }, a + ':' + b);
            const old = detailPixels(current, width, height);
            if (!r) {
              expect(
                old.w * b === old.h * a || Math.max((old.h * a) / b / width, (old.w * b) / a / height) > 0.98,
              ).toBe(true);
              continue;
            }
            const result = detailPixels(r, width, height);
            expect(result.w * b).toEqual(result.h * a);
            expect(result.x <= old.x && result.y <= old.y).toBe(true);
            expect(result.x + result.w >= old.x + old.w && result.y + result.h >= old.y + old.h).toBe(true);
            expect(result.x + result.w <= width && result.y + result.h <= height).toBe(true);
            expect(fitDetailRegion(r, { width, height }, a + ':' + b)).toBeUndefined();
          }
      }
    }
  });
  it.each([
    [4850, -4353],
    [2150, -2338],
  ])('keeps the minimum width on a half-pixel boundary at %i px', (width, dx) => {
    const height = 1885;
    const from = { x: 0.97, y: 0.51, w: 0.03, h: 0.03 };
    const current = detailPixels(from, width, height);
    const moved = moveDetailRegion(from, { width, height }, dx, 0);
    const result = detailPixels(moved, width, height);
    expect(moved.w).toBeGreaterThanOrEqual(0.03);
    expect(result.w).toBe(current.w);
    expect(Math.abs(result.x - Math.max(0, current.x + dx))).toBeLessThanOrEqual(1);
  });
  it('slides without shrinking on boundaries and nudges by exactly one source pixel', () => {
    const size = { width: 959, height: 1281 };
    const p = detailPixels(box, size.width, size.height);
    const once = moveDetailRegion(box, size, 1, -1);
    expect(detailPixels(once, size.width, size.height)).toEqual({ ...p, x: p.x + 1, y: p.y - 1 });
    const edge = moveDetailRegion(box, size, 10000, -10000);
    expect(detailPixels(edge, size.width, size.height)).toEqual({ ...p, x: size.width - p.w, y: 0 });
    expect(moveDetailRegion(box, size, 0, 0)).toEqual(box);
    expect(moveDetailRegion(box, size, NaN, 2)).toEqual(box);
  });
});
