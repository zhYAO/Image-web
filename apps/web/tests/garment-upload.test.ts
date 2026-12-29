import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES } from '@zimage/domain';
import { prepareGarmentUpload } from '@/gateways/garment-upload';
import { normalizeReferenceUploadFile } from '@/gateways/reference-upload-file';
import {
  readReferenceBytes,
  referenceJpeg,
  referencePng,
  referenceWebp,
  stubReferenceBitmap,
} from './reference-file-fixtures';

// A single SOF and scan header for the mocked decoder. The shared JPEG
// fixture has three extra bytes between DQT and SOF, so keep it as a
// negative header test and use a correctly delimited stream for resizing.
const framedJpeg = Uint8Array.from([...referenceJpeg.slice(0, 140), ...referenceJpeg.slice(143)]);
const marker = Uint8Array.of(0xef, 0xd7, 0x3d, 0x95, 0, 0, 0, 0);
const file = (parts: BlobPart[], name = '外套.jpg') =>
  new File(parts, name, { type: 'image/jpeg', lastModified: 123 });
function simulated(bytes: Uint8Array<ArrayBuffer>, size = MAX_UPLOAD_BYTES + 1) {
  const f = file([bytes]);
  Object.defineProperty(f, 'size', { value: size });
  return f;
}
let bitmap: ReturnType<typeof stubReferenceBitmap>;
let draw: ReturnType<typeof vi.fn>;
let encode: ReturnType<typeof vi.fn>;
beforeEach(() => {
  bitmap = stubReferenceBitmap();
  draw = vi.fn();
  encode = vi.fn((fn: BlobCallback) => fn(new Blob([referencePng], { type: 'image/png' })));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: draw,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((...args) => encode(...args));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('local garment upload preparation', () => {
  it('removes only the recognized 24-byte post-EOI record on a copy without decoding and re-encoding the JPEG', async () => {
    const raw = file([framedJpeg, marker, new Uint8Array(16).fill(90)]);
    const result = await prepareGarmentUpload(raw);
    expect(raw.size).toBe(framedJpeg.length + 24);
    expect(result).toMatchObject({ type: 'image/jpeg', lastModified: 123 });
    expect(await readReferenceBytes(result)).toEqual(framedJpeg);
    expect(draw).not.toHaveBeenCalled();
    expect(await normalizeReferenceUploadFile(raw)).toBe(raw);
  });
  it('keeps ordinary bytes, rejects other trailers and missing end markers without repairing them', async () => {
    for (const source of [framedJpeg, referencePng, referenceWebp]) {
      const raw = file([source]);
      expect(await readReferenceBytes(await prepareGarmentUpload(raw))).toEqual(source);
    }
    for (const pieces of [
      [framedJpeg, new Uint8Array(24)],
      [framedJpeg.slice(0, -2), marker, new Uint8Array(16)],
      [referencePng, marker, new Uint8Array(16)],
    ]) {
      const raw = file(pieces);
      await expect(prepareGarmentUpload(raw)).rejects.toThrow();
      expect(await readReferenceBytes(raw)).toEqual(Uint8Array.from(pieces.flatMap((value) => [...value])));
    }
    expect(draw).not.toHaveBeenCalled();
  });
  it('checks a small, highly compressed photo before allocating an oversized or animated bitmap', async () => {
    const bomb = referencePng.slice(),
      data = new DataView(bomb.buffer);
    data.setUint32(16, 6000);
    data.setUint32(20, 6001);
    const animated = referencePng.slice();
    animated.set([97, 99, 84, 76], 37);
    await expect(prepareGarmentUpload(file([bomb]))).rejects.toThrow('过大');
    await expect(prepareGarmentUpload(file([animated]))).rejects.toThrow('无法读取');
    expect(bitmap.decode).not.toHaveBeenCalled();
  });
  it.each([referencePng, referenceWebp, framedJpeg])(
    'fits an oversized still image locally, keeps the ordinary upload cap and verifies the output',
    async (source) => {
      const big = simulated(source);
      await expect(normalizeReferenceUploadFile(big)).rejects.toThrow();
      bitmap.decode.mockResolvedValue({ width: 4160, height: 5552, close: bitmap.close });
      const copy = await prepareGarmentUpload(big);
      expect(copy.size).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
      expect(copy.name).toBe('外套.png');
      expect(copy.type).toBe('image/png');
      expect(draw).toHaveBeenCalledWith(expect.anything(), 0, 0, 2302, 3072);
      expect(bitmap.close).toHaveBeenCalled();
      expect(encode).toHaveBeenCalledWith(expect.anything(), 'image/png');
    },
  );
  it('shrinks again on a noisy file and releases a failed decode or encode for retry', async () => {
    const big = simulated(referencePng);
    encode.mockImplementationOnce((fn: BlobCallback) =>
      fn({ size: MAX_UPLOAD_BYTES + 1, type: 'image/png' } as Blob),
    );
    encode.mockImplementationOnce((fn: BlobCallback) => fn(null));
    bitmap.decode.mockResolvedValue({ width: 5000, height: 5000, close: bitmap.close });
    await expect(prepareGarmentUpload(big)).rejects.toThrow();
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(draw).toHaveBeenCalledTimes(2);
    await expect(prepareGarmentUpload(big)).resolves.toMatchObject({ type: 'image/png' });
  });
  it('rejects unsupported, oversized or corrupt decoded copies, and closes any allocated bitmap', async () => {
    bitmap.decode.mockRejectedValueOnce(new Error('decode'));
    await expect(prepareGarmentUpload(simulated(referencePng))).rejects.toThrow('无法读取');
    bitmap.decode.mockResolvedValueOnce({ width: 8000, height: 5000, close: bitmap.close });
    await expect(prepareGarmentUpload(simulated(referencePng))).rejects.toThrow('过大');
    encode.mockImplementationOnce((fn: BlobCallback) =>
      fn(new Blob([referenceWebp], { type: 'image/webp' })),
    );
    await expect(prepareGarmentUpload(simulated(referencePng))).rejects.toThrow('无法读取');
    expect(bitmap.close).toHaveBeenCalledTimes(2);
    vi.stubGlobal('createImageBitmap', undefined);
    await expect(prepareGarmentUpload(simulated(referencePng))).rejects.toThrow('浏览器');
  });
  it('never starts another large image decode while the previous image is being encoded', async () => {
    let finish: BlobCallback | undefined;
    encode.mockImplementationOnce((f: BlobCallback) => {
      finish = f;
    });
    const a = prepareGarmentUpload(simulated(referencePng));
    const b = prepareGarmentUpload(simulated(referenceWebp));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(bitmap.decode).toHaveBeenCalledOnce();
    finish!(new Blob([referencePng], { type: 'image/png' }));
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
    expect(bitmap.close).toHaveBeenCalledTimes(4);
  });
  it('rejects truncated chunks, second still frames and animated WebP before the expensive decode', async () => {
    const riff = (source: Uint8Array<ArrayBuffer>) => {
      new DataView(source.buffer).setUint32(4, source.length - 8, true);
      return simulated(source);
    };
    const animation = referenceWebp.slice();
    animation.set([65, 78, 73, 77], 12);
    const frames = Uint8Array.from([...referenceWebp, ...referenceWebp.slice(12)]);
    const truncated = Uint8Array.from([...referenceWebp, 1, 2, 3]);
    for (const big of [
      riff(animation),
      riff(frames),
      riff(truncated),
      simulated(referencePng.slice(0, -1)),
    ]) {
      await expect(prepareGarmentUpload(big)).rejects.toThrow();
    }
    expect(bitmap.decode).not.toHaveBeenCalled();
  });
  it('does not decode a large file removed before its turn', async () => {
    await expect(prepareGarmentUpload(simulated(referencePng), () => false)).rejects.toThrow();
    expect(bitmap.decode).not.toHaveBeenCalled();
  });
  it('enforces source limits before decoding, including mislabeled pictures and animation', async () => {
    const bomb = referencePng.slice();
    new DataView(bomb.buffer).setUint32(16, 50000);
    const animated = referencePng.slice();
    animated.set([97, 99, 84, 76], 37);
    for (const big of [
      simulated(referencePng, 33 * 1024 * 1024),
      simulated(bomb),
      simulated(animated),
      simulated(new Uint8Array(60)),
      simulated(referenceJpeg.slice(0, 13)),
      simulated(referenceJpeg),
    ]) {
      await expect(prepareGarmentUpload(big)).rejects.toThrow();
    }
    expect(bitmap.decode).not.toHaveBeenCalled();
  });
});
