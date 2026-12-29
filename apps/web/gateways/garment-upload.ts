import {
  MAX_REFERENCE_EDGE,
  MAX_UPLOAD_BYTES,
  referenceMimeFromHeader,
  type ReferenceMime,
} from '@zimage/domain';
import { normalizeReferenceUploadFile } from './reference-upload-file';

// This limit only applies to local preparation. The HTTP, storage and provider
// limits still apply to the finished copy. Never rasterize a Logo this way.
const sourceLimit = 32 * 1024 * 1024;
const pixelsLimit = 36_000_000;
const tooLarge = () =>
  Error(`服装照片过大，请使用 32 MB、3600 万像素以内，最长边不超过 ${MAX_REFERENCE_EDGE} 像素的静态照片。`);
const invalid = () => Error('无法读取服装照片，请另存为静态 PNG、JPG 或 WebP 后重试。');

function bytes(blob: Blob) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = reader.onabort = () => reject(invalid());
    reader.readAsArrayBuffer(blob);
  });
}

// Highly compressed files can also expand to very large bitmaps. These
// checks don't replace browser decoding or server validation of the upload.
function checkBounds(width: number, height: number) {
  if (!width || !height) throw invalid();
  if (Math.max(width, height) > MAX_REFERENCE_EDGE || width * height > pixelsLimit) throw tooLarge();
}
function preflight(b: Uint8Array, mime: ReferenceMime) {
  const data = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const name = (i: number) => String.fromCharCode(...b.subarray(i, i + 4));
  if (mime === 'image/png') {
    if (b.length < 33 || name(12) !== 'IHDR' || data.getUint32(8) !== 13) throw invalid();
    checkBounds(data.getUint32(16), data.getUint32(20));
    for (let i = 8, n = 0; i + 12 <= b.length && ++n <= 32768;) {
      const type = name(i + 4);
      const len = data.getUint32(i);
      if (['acTL', 'fcTL', 'fdAT'].includes(type) || (type === 'IHDR' && i !== 8)) throw invalid();
      i += 12 + len;
      if (type === 'IEND') {
        if (len || i !== b.length) throw invalid();
        return;
      }
    }
  } else if (mime === 'image/webp') {
    if (data.getUint32(4, true) + 8 !== b.length) throw invalid();
    let still = false,
      i = 12;
    for (let n = 0; i + 8 <= b.length && ++n <= 32768;) {
      const type = name(i),
        len = data.getUint32(i + 4, true),
        p = i + 8;
      if (p + len > b.length || (len & 1 && b[p + len] !== 0) || type === 'ANIM' || type === 'ANMF')
        throw invalid();
      if (type === 'VP8X') {
        if (i !== 12 || len !== 10 || b[p]! & 2) throw invalid();
        const edge = (at: number) => 1 + data.getUint16(at, true) + b[at + 2]! * 65536;
        checkBounds(edge(p + 4), edge(p + 7));
      } else if (type === 'VP8 ' || type === 'VP8L') {
        if (still || len < (type === 'VP8 ' ? 10 : 5)) throw invalid();
        if (type === 'VP8 ')
          checkBounds(data.getUint16(p + 6, true) & 0x3fff, data.getUint16(p + 8, true) & 0x3fff);
        else {
          const bits = data.getUint32(p + 1, true);
          checkBounds((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
        }
        still = true;
      }
      i = p + len + (len & 1);
    }
    if (still && i === b.length) return;
  } else {
    if (b.at(-2) !== 255 || b.at(-1) !== 0xd9) throw invalid();
    let frame = false;
    for (let p = 2, n = 0; p + 4 <= b.length && ++n <= 32768;) {
      if (b[p++] !== 255) throw invalid();
      while (b[p] === 255) p++;
      if (p + 3 > b.length) throw invalid();
      const type = b[p++]!,
        len = data.getUint16(p);
      if (len < 2 || p + len > b.length) throw invalid();
      if (type === 0xda) {
        if (frame && p + len < b.length - 2) return;
        throw invalid();
      }
      if (type >= 0xc0 && type <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(type)) {
        if (len < 8 || frame) throw invalid();
        checkBounds(data.getUint16(p + 5), data.getUint16(p + 3));
        frame = true;
      }
      p += len;
    }
  }
  throw invalid();
}
async function reducePhoto(file: File, mime: ReferenceMime) {
  if (typeof createImageBitmap !== 'function')
    throw Error('此浏览器不能缩小大图，请先将服装照片缩至 10 MB 以内。');
  const image = await createImageBitmap(new Blob([file], { type: mime }), {
    imageOrientation: 'from-image',
  }).catch(() => {
    throw invalid();
  });
  const canvas = document.createElement('canvas');
  try {
    checkBounds(image.width, image.height);
    const longest = Math.max(image.width, image.height);
    for (const edge of [3072, 2560, 2048, 1536]) {
      const scale = Math.min(1, edge / longest);
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw invalid();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const copy = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!copy?.size || copy.type !== 'image/png') throw invalid();
      if (copy.size <= MAX_UPLOAD_BYTES) {
        const stem =
          file.name
            .replace(/\.[^.]*$/, '')
            .trim()
            .slice(0, 251) || 'garment';
        return new File([copy], stem + '.png', { type: copy.type, lastModified: file.lastModified });
      }
    }
    throw tooLarge();
  } finally {
    canvas.width = canvas.height = 0;
    image.close();
  }
}
let next = Promise.resolve();
async function stripPhotoTrailer(original: File) {
  if (original.size < 26) return original;
  // Some photo exports append a 24-byte record *after* the EOI marker.
  // Recognize the exact header, preserving all JPEG segments and EXIF.
  const tail = await bytes(original.slice(-26));
  if (![0xff, 0xd9, 0xef, 0xd7, 0x3d, 0x95, 0, 0, 0, 0].every((v, i) => v === tail[i])) return original;
  if (referenceMimeFromHeader(await bytes(original.slice(0, 12))) !== 'image/jpeg') return original;
  return new File([original.slice(0, -24)], original.name, {
    type: 'image/jpeg',
    lastModified: original.lastModified,
  });
}

export async function prepareGarmentUpload(file: File, isCurrent = () => true): Promise<File> {
  if (file.size > sourceLimit) throw tooLarge();
  // Serialize decoding, not network I/O. Skip work removed from either upload lane.
  const job = next.then(async () => {
    if (!isCurrent()) throw invalid();
    const source = await stripPhotoTrailer(file);
    const raw = await bytes(source);
    const mime = referenceMimeFromHeader(raw);
    if (mime) preflight(raw, mime);
    if (!isCurrent()) throw invalid();
    // The shared normalizer handles unsupported types, filenames and metadata.
    if (source.size <= MAX_UPLOAD_BYTES) return normalizeReferenceUploadFile(source);
    if (!mime) throw invalid();
    return normalizeReferenceUploadFile(await reducePhoto(source, mime));
  });
  next = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}
