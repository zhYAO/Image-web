import {zipEntryHeaders,zipDirectory} from '@zimage/domain';
import { crc32 } from 'node:zlib';
import { renderPanel } from './commerce-caption';
import { pictureSketch } from './commerce-inspection';
import type { RenderFrame } from './commerce-framing';
import type { CommerceSlot, CommerceCaption, CommerceInspection } from '@zimage/domain';
import { beginWork, trackFinalizer } from '@/server/lifecycle/request-lifecycle';
import { compositeOnWhite, decodeRaster, RASTER_LIMITS, MAX_RASTER_PIXELS, opaqueRasterPng, orientRaster, whiteRaster, withRasterWork, writeRaster } from '../images/raster-engine';
import { nativePanelPng, stageNativeExport } from '../native/export';
import { requireImageCapacity } from '../native/image-tool';
import { releaseIdleDeliverySources } from './export-source';
import { inspectRaster } from '../images/raster-header';
import { ApiRouteError } from '@/server/api-error';
import { renderCommerceSafePng } from './commerce-safe-export';

export type ExportFormat = 'jpg' | 'png';
export interface ExportImage { name: string; bytes: Uint8Array; width: number; height: number; target?: { width: number; height: number }; focus?: { x:number; y:number }; frame?: RenderFrame; caption?:CommerceCaption }

// If the provider returned a different ratio, use the largest integer
// crop with the requested ratio. Never upscale an exact garment canvas.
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

function requirePanelCapacity(source: Uint8Array, target?: ExportImage['target'], releaseIdle?: () => void) {
  if (process.env.ZIMAGE_BACKEND === 'native' && process.env.ZIMAGE_NATIVE_API_MIB) {
    const { width, height } = inspectRaster(source, RASTER_LIMITS);
    const outputPixels = target ? target.width * target.height : width * height;
    // Source, decoded RGBA, destination and codec work buffers.
    const work = 4 + Math.ceil((source.byteLength * 2 + width * height * 8 + outputPixels * 6) / 1048576);
    requireImageCapacity(work, releaseIdle);
  }
}

export async function renderCommerceImage(source: Uint8Array, format: ExportFormat, target?: { width: number; height: number }, focus = { x: 0.5, y: 0.5 }, safeExport?: 'ec03-white-8', frame?: RenderFrame, caption?:CommerceCaption, inspect=false): Promise<{ bytes: Uint8Array; width: number; height: number; inspection?:CommerceInspection }> {
  if (safeExport) {
    if (format !== 'png' || target) throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '安全导出只支持无裁切的单张 PNG。' });
    return renderCommerceSafePng(source);
  }
  return withRasterWork(async () => {
    requirePanelCapacity(source, target, () => releaseIdleDeliverySources(source));
    const { pixels, meta } = await decodeRaster(source);
    const oriented = orientRaster(pixels, meta.orientation);
    const output = target ? await renderPanel(oriented, target, frame ?? {fit:'cover',...focus},caption) : oriented;
    const final = format==='jpg' && meta.hasAlpha ? whiteRaster(output.width,output.height) : output;
    if(final!==output) compositeOnWhite(final,output,0,0);
    const bytes=await writeRaster(final,format);
    const inspection:CommerceInspection|undefined=inspect?{
      version:1, source:pictureSketch(oriented),
      final:pictureSketch(format==='jpg'?(await decodeRaster(bytes)).pixels:final),
    }:undefined;
    return { bytes, width: output.width, height: output.height, ...(inspection?{inspection}:{}) };
  });
}

export function prepareStitchSource(bytes: Uint8Array, target?: ExportImage['target'], focus?: ExportImage['focus'], frame?: RenderFrame,caption?:CommerceCaption) {
  const meta = inspectRaster(bytes, RASTER_LIMITS);
  const width = target?.width ?? (meta.orientation >= 5 ? meta.height : meta.width);
  const height = target?.height ?? (meta.orientation >= 5 ? meta.width : meta.height);
  return { bytes, width, height, target, focus, frame, caption };
}

export function stitchGeometry(images: Pick<ExportImage, 'width' | 'height'>[]) {
  if (!images.length) throw new Error('empty_export');
  if (images.some(({width,height}) => !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)) throw new Error('invalid_image_dimensions');
  const width = Math.max(...images.map(image => image.width));
  const height = images.reduce((sum, image) => sum + image.height, 0);
  if (width > 8192 || height > 60000 || width * height > MAX_RASTER_PIXELS)
    throw new ApiRouteError({ code:'bad_request', status:400, retryable:false, message:'长图超过尺寸上限，请减少选图或分批下载。' });
  return { width, height };
}

async function renderStitchPanel(image: ExportImage) {
  requirePanelCapacity(image.bytes, image.target);
  const {pixels,meta} = await decodeRaster(image.bytes);
  const oriented = orientRaster(pixels,meta.orientation);
  const output = image.target ? await renderPanel(oriented, image.target, image.frame ?? {fit:'cover',x:0.5,y:0.5,...image.focus},image.caption) : oriented;
  if (output.width !== image.width || output.height !== image.height) throw new Error('invalid_image_dimensions');
  return output;
}

export function stitchNativePng(images: ExportImage[], signal: AbortSignal) {
  const { width, height } = stitchGeometry(images);
  async function* panels() {
    for (const image of images) {
      signal.throwIfAborted();
      yield await renderStitchPanel(image);
    }
  }
  return withRasterWork(() => stageNativeExport(() => nativePanelPng(panels(), width, height, signal), signal));
}

export async function stitchCommerceImages(images: ExportImage[], format: ExportFormat) {
  const { width, height } = stitchGeometry(images);
  return withRasterWork(async () => {
    // The stitched canvas, RGB scanlines, encoder scratch and response
    // buffers must fit at the same time. Reject before allocating the canvas.
    requireImageCapacity(8 + Math.ceil(width * height * (format === 'png' ? 16 : 20) / 1048576));
    const canvas = whiteRaster(width, height);
    let top = 0;
    for (const image of images) {
      const output = await renderStitchPanel(image);
      compositeOnWhite(canvas, output, 0, top);
      top += image.height;
    }
    return format === 'png' ? opaqueRasterPng(canvas) : writeRaster(canvas, format);
  });
}

type ZipFile = { name: string; bytes: Uint8Array };

export function zipCommerceImages(files: ZipFile[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const headers = zipEntryHeaders(file.name,file.bytes.length,offset,crc32(file.bytes));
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
      const headers = zipEntryHeaders(file.name,file.bytes.length,offset,crc32(file.bytes));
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
