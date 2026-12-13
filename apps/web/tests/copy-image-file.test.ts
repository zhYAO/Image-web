import { afterEach, expect, it, vi } from 'vitest';
import { createCopyImageFile } from '@/features/commerce/copy-image-file';
import { readReferenceBytes, referencePng, stubReferenceBitmap } from './reference-file-fixtures';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function canvasFixture(width: number, height: number, blobs: (Blob | null)[]) {
  const { decode, close } = stubReferenceBitmap();
  decode.mockResolvedValue({ width, height, close });
  const context = { drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(blobs.shift() ?? null));
  return { context, encode, close };
}

it('preserves the original bytes and aspect ratio, limits the long edge, and releases the bitmap', async () => {
  const original = new File([referencePng], '商品.png', { type: 'image/png' });
  const { context, close } = canvasFixture(4096, 3072, [new Blob(['encoded'], { type: 'image/webp' })]);
  const copy = await createCopyImageFile(original);
  expect(copy).not.toBe(original);
  expect(copy).toMatchObject({ name: 'copy-analysis.webp', size: 7, type: 'image/webp' });
  expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 896, 672);
  expect(context.fillRect).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  expect(await readReferenceBytes(original)).toEqual(referencePng);
});

it('falls back when the browser returns PNG for WebP and redraws oversized JPEGs from the source', async () => {
  const { context, encode } = canvasFixture(2000, 4000, [
    new Blob(['png'], { type: 'image/png' }),
    new Blob([new Uint8Array(192 * 1024 + 1)], { type: 'image/jpeg' }),
    new Blob(['small'], { type: 'image/jpeg' }),
  ]);
  const copy = await createCopyImageFile(new File([referencePng], 'input.png'));
  expect(copy).toMatchObject({ name: 'copy-analysis.jpg', size: 5, type: 'image/jpeg' });
  expect(encode).toHaveBeenCalledTimes(3);
  expect(context.drawImage.mock.calls[2]![0]).toBe(context.drawImage.mock.calls[0]![0]);
  expect(context.drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 336, 672);
  expect(context.fillStyle).toBe('#fff');
});

it('never enlarges a small image or silently sends a full original on encoding failure', async () => {
  const { context, close } = canvasFixture(64, 48, []);
  await expect(createCopyImageFile(new File([referencePng], 'input.png'))).rejects.toThrow('分析图');
  expect(context.drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 64, 48);
  expect(close).toHaveBeenCalledOnce();
});
