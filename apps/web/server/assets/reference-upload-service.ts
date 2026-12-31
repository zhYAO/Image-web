import {
  hasReferenceExtension, isReferenceSize, MAX_REFERENCE_EDGE, MAX_UPLOAD_BYTES, referenceMimeFromHeader,
} from '@zimage/domain';

import { decodeRaster, RASTER_LIMITS, withRasterWork } from '../images/raster-engine';
import { inspectRaster, type RasterFormat } from '../images/raster-header';
import { isolatedRaster, runImageTool } from '../native/image-tool';
import { ApiRouteError } from '@/server/api-error';

interface ReferenceUploadInput {
  bytes: Uint8Array;
  mimeType: string;
  name: string;
  size: number;
}

function invalidUpload(message: string) {
  return new ApiRouteError({
    code: 'bad_request',
    details: { field: 'file' },
    message,
    retryable: false,
    status: 400,
  });
}

export async function validateReferenceUpload(input: ReferenceUploadInput) {
  if (!input.name.trim() || input.name.length > 255) {
    throw invalidUpload('参考图文件名长度无效。');
  }
  if (!isReferenceSize(input.size) || input.size !== input.bytes.byteLength) {
    throw invalidUpload('参考图必须小于或等于 10 MB。');
  }

  const extension = input.name.split('.').at(-1)?.toLowerCase() ?? '';
  const mime = referenceMimeFromHeader(input.bytes);
  if (!mime || input.mimeType !== mime || !hasReferenceExtension(mime, extension)) {
    throw invalidUpload('仅支持内容与扩展名一致的 PNG、JPEG 或 WebP 图片。');
  }

  try {
    const limits = { ...RASTER_LIMITS, maxBytes: MAX_UPLOAD_BYTES, maxEdge: MAX_REFERENCE_EDGE,
      expectedFormat: input.mimeType.slice(6) as RasterFormat };
    const metadata = await withRasterWork(async () => {
      if (!isolatedRaster()) return (await decodeRaster(input.bytes, limits)).meta;
      const header = inspectRaster(input.bytes, limits);
      if ((await runImageTool('validate', input.bytes, header, 2)).toString() !== 'OK')
        throw invalidUpload('参考图无法安全解码。');
      return header;
    });
    return {
      extension: extension === 'jpeg' ? 'jpg' : extension,
      height: metadata.height,
      width: metadata.width,
    };
  } catch (error: unknown) {
    if (error instanceof ApiRouteError) throw error;
    throw invalidUpload('参考图损坏或无法安全解码。');
  }
}
