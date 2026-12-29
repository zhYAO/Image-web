import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detailPixels, garmentDetail } from '@/features/commerce/workbench/garment-detail';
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
