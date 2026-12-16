import { crc32 } from 'node:zlib';
import type { CommerceSlot } from '@zimage/domain';
import { beginWork, trackFinalizer } from '@/server/lifecycle/request-lifecycle';
import { compositeOnWhite, decodeRaster, RASTER_LIMITS, fitCoverRaster, MAX_RASTER_PIXELS, opaqueRasterPng, orientRaster, whiteRaster, withRasterWork, writeRaster } from '../images/raster-engine';
import { inspectRaster } from '../images/raster-header';
import { ApiRouteError } from '@/server/api-error';
import { renderCommerceSafePng } from './commerce-safe-export';

export type ExportFormat = 'jpg' | 'png';
export interface ExportImage { name: string; bytes: Uint8Array; width: number; height: number; target?: { width: number; height: number }; focus?: { x:number; y:number } }

// GPT's portrait / landscape canvases are 2:3 and 3:2. Use the largest
// integer crop with the requested ratio and never upscale the original.
export function commerceCropTarget(source: Uint8Array, ratio: CommerceSlot['aspectRatio']) {
  if (ratio === '1:1') return;
  const { width, height, orientation } = inspectRaster(source, RASTER_LIMITS);
  const [w, h] = orientation >= 5 ? [height, width] : [width, height];
  const [x, y] = ratio.split(':').map(Number);
  if (!x || !y || w * y === h * x) return;
  const units = Math.floor(Math.min(w / x, h / y));
  if (units < 1) throw new Error('invalid_image_dimensions');
  return { width: x * units, height: y * units };
}

export async function renderCommerceImage(source: Uint8Array, format: ExportFormat, target?: { width: number; height: number }, focus = { x: 0.5, y: 0.5 }, safeExport?: 'ec03-white-8'): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  if (safeExport) {
    if (format !== 'png' || target) throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '安全导出只支持无裁切的单张 PNG。' });
    return renderCommerceSafePng(source);
  }
  return withRasterWork(async () => {
    const { pixels, meta } = await decodeRaster(source);
    const oriented = orientRaster(pixels, meta.orientation);
    const output = target ? fitCoverRaster(oriented, target.width, target.height, focus) : oriented;
    return { bytes: await writeRaster(output, format), width: output.width, height: output.height };
  });
}

export function prepareStitchSource(bytes: Uint8Array, target?: ExportImage['target'], focus?: ExportImage['focus']) {
  const meta = inspectRaster(bytes, RASTER_LIMITS);
  const width = target?.width ?? (meta.orientation >= 5 ? meta.height : meta.width);
  const height = target?.height ?? (meta.orientation >= 5 ? meta.width : meta.height);
  return { bytes, width, height, target, focus };
}

export async function stitchCommerceImages(images: ExportImage[], format: ExportFormat) {
  if (!images.length) throw new Error('empty_export');
  if (images.some(({width,height}) => !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)) throw new Error('invalid_image_dimensions');
  const width = Math.max(...images.map(image => image.width));
  const height = images.reduce((sum, image) => sum + image.height, 0);
  if (width > 8192 || height > 60000 || width * height > MAX_RASTER_PIXELS) throw new Error('long_image_too_large');
  return withRasterWork(async () => {
    const canvas = whiteRaster(width, height);
    let top = 0;
    for (const image of images) {
      const {pixels,meta} = await decodeRaster(image.bytes);
      const oriented = orientRaster(pixels,meta.orientation);
      const output = image.target ? fitCoverRaster(oriented, image.width, image.height, image.focus ?? {x:0.5,y:0.5}) : oriented;
      if (output.width !== image.width || output.height !== image.height) throw new Error('invalid_image_dimensions');
      compositeOnWhite(canvas, output, 0, top);
      top += image.height;
    }
    return format === 'png' ? opaqueRasterPng(canvas) : writeRaster(canvas, format);
  });
}

type ZipFile = { name: string; bytes: Uint8Array };

function zipEntryHeaders(file: ZipFile, offset: number) {
  const name = new TextEncoder().encode(file.name);
  const checksum = crc32(file.bytes);
  const size = file.bytes.length;
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(size, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  local.set(name, 30);

  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(size, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);
  central.set(name, 46);
  return { local, central };
}

function* zipDirectory(directory: Uint8Array[], offset: number) {
  const size = directory.reduce((sum, entry) => sum + entry.length, 0);
  yield* directory;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  yield end;
}

export function zipCommerceImages(files: ZipFile[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const headers = zipEntryHeaders(file, offset);
    chunks.push(headers.local, file.bytes);
    central.push(headers.central);
    offset += headers.local.length + file.bytes.length;
  }
  return Buffer.concat([...chunks, ...zipDirectory(central, offset)]);
}

export function zipCommerceStream(files: AsyncIterable<ZipFile>): ReadableStream<Uint8Array> {
  async function* chunks() {
    const directory: Uint8Array[] = [];
    let offset = 0;
    for await (const file of files) {
      const headers = zipEntryHeaders(file, offset);
      yield headers.local;
      yield file.bytes;
      directory.push(headers.central);
      offset += headers.local.length + file.bytes.length;
    }
    yield* zipDirectory(directory, offset);
  }
  const iterator = chunks();
  const endExport = beginWork('activeExports');
  const closeIterator = () => trackFinalizer(async () => {
    try { await iterator.return(undefined); } finally { endExport(); }
  });
  return new ReadableStream({
    async pull(controller) {
      try { const result = await iterator.next(); if (result.done) { controller.close(); endExport(); } else controller.enqueue(result.value); }
      catch (cause) { try { await closeIterator(); } finally { controller.error(cause); } }
    },
    async cancel() { await closeIterator(); },
  });
}
