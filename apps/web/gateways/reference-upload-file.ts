import {
  hasReferenceExtension, MAX_REFERENCE_EDGE, MAX_UPLOAD_BYTES, referenceExtensions,
  referenceMimeFromHeader, WorkspaceError,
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

async function dimensions(blob: Blob): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try { return { width: bitmap.width, height: bitmap.height }; }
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
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export async function normalizeReferenceUploadFile(file: File): Promise<File> {
  if (file.size > MAX_UPLOAD_BYTES) throw unreadable('每张参考图不能超过 10 MB。');
  if (file.size === 0) throw unreadable();
  const mime = referenceMimeFromHeader(await readHeader(file));
  if (!mime) throw unreadable();
  // Decode only supported raster contents with the detected MIME. The original
  // filename/type may be incorrect; neither authorizes untrusted contents.
  let decoded: { width: number; height: number };
  try { decoded = await dimensions(new Blob([file], { type: mime })); }
  catch { throw unreadable(); }
  if (decoded.width < 1 || decoded.height < 1) throw unreadable();
  if (decoded.width > MAX_REFERENCE_EDGE || decoded.height > MAX_REFERENCE_EDGE) {
    throw unreadable(`图片尺寸过大，最长边不能超过 ${MAX_REFERENCE_EDGE} 像素。`);
  }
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
