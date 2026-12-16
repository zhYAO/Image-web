import {
  hasReferenceExtension, MAX_REFERENCE_EDGE, MAX_UPLOAD_BYTES, referenceExtensions,
  referenceMimeFromHeader, type ReferenceMime, WorkspaceError,
} from '@zimage/domain';

function unreadable(message = '这张图片无法读取，请另存为 PNG、JPEG 或 WebP 后重试。') {
  return new WorkspaceError({ code: 'BAD_REQUEST', message, retryable: false });
}

function readHeader(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = reader.onabort = () => reject(unreadable('图片读取失败，请重新选择这张图片。'));
    reader.readAsArrayBuffer(file.slice(0, 12));
  });
}

export async function withReferenceImage<T>(file: File, read: (
  image: ImageBitmap | HTMLImageElement, width: number, height: number, mime: ReferenceMime,
) => T | Promise<T>): Promise<T> {
  if (file.size > MAX_UPLOAD_BYTES) throw unreadable('每张参考图不能超过 10 MB。');
  if (file.size === 0) throw unreadable();
  const mime = referenceMimeFromHeader(await readHeader(file));
  if (!mime) throw unreadable();
  // Decode only raster bytes with the detected MIME, even if the filename lies.
  const blob = new Blob([file], { type: mime });
  const inspect = (image: ImageBitmap | HTMLImageElement, width: number, height: number) => {
    if (width < 1 || height < 1) throw unreadable();
    if (width > MAX_REFERENCE_EDGE || height > MAX_REFERENCE_EDGE) {
      throw unreadable(`图片尺寸过大，最长边不能超过 ${MAX_REFERENCE_EDGE} 像素。`);
    }
    return read(image, width, height, mime);
  };
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(blob); }
    catch { throw unreadable(); }
    try { return await inspect(bitmap, bitmap.width, bitmap.height); }
    finally { bitmap.close(); }
  }
  const image = new Image();
  const url = URL.createObjectURL(blob);
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(unreadable());
    });
    image.src = url;
    await loaded;
    return await inspect(image, image.naturalWidth, image.naturalHeight);
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

// A File's bytes are immutable. Reuse successful validation, including metadata-only
// copies, across the picker and the gateway. Rejected or aborted reads may retry.
const preparedReferences = new WeakMap<File, Promise<File>>();
export function normalizeReferenceUploadFile(file: File): Promise<File> {
  const existing = preparedReferences.get(file);
  if (existing) return existing;
  const result = prepareReference(file).then(prepared => {
    if (prepared !== file) preparedReferences.set(prepared, Promise.resolve(prepared));
    return prepared;
  }, error => {
    preparedReferences.delete(file);
    throw error;
  });
  preparedReferences.set(file, result);
  return result;
}

async function prepareReference(file: File): Promise<File> {
  const mime = await withReferenceImage(file, (_image, _width, _height, type) => type);
  const suffix = referenceExtensions[mime][0];
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (file.type === mime && hasReferenceExtension(mime, extension)
    && file.name.trim() && file.name.length <= 255) return file;
  const basename = file.name.split(/[/\\]/).at(-1) ?? '';
  const stem = basename.replace(/\.[^.]*$/, '').trim() || 'reference';
  const name = `${stem.slice(0, 254 - suffix.length)}.${suffix}`;
  // Metadata-only copy: preserve the source bytes, EXIF and transparency.
  return new File([file], name, { type: mime, lastModified: file.lastModified });
}
