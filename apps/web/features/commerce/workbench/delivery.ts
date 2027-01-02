import {
  isListingSet,
  garmentDefaultFrame,
  garmentSlotFrame,
  garmentViewLabel,
  type CommerceGateway,
  type CommerceFrame,
  type CommerceInspection,
  type CommerceTask,
  type CommerceSlot,
  type CommerceItem,
} from '@zimage/domain';
import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { zipDirectory, zipEntryHeaders } from '@zimage/domain';
import { downloadCommerceFile } from '../commerce-ui';
import { listingProgress, readReferenceFile } from '../product-set-delivery';
import { encodeCanvas, originalBlob, saveFile } from './sizing';
import { numberOf } from './tools';

export type Format = 'png' | 'jpg';
export type Output = {
  id: string;
  label: string;
  index: number;
  slot?: CommerceSlot;
  image?: CommerceItem;
  latest?: CommerceItem;
  review?: boolean;
  size?: Blob;
  frame?: CommerceFrame;
  proof?: { blob?: Blob; error?: string; inspection?: CommerceInspection };
};
export const usable = (output: Output) => !!(output.size || output.image);
export function deliverySourceOf(task: CommerceTask, output: Output): string {
  const parts = ['任务 #' + task.id.slice(-6), 'v' + task.revision];
  if (output.size) {
    parts.push('本地排版');
  } else if (output.image) {
    parts.push('成图 #' + output.image.generationId.slice(-6));
  }
  const presentation = task.apparel?.presentation;
  const frame =
    presentation &&
    output.slot &&
    garmentSlotFrame(task.apparel, output.slot, task.brief.description, undefined, task.brief.facts);
  if (frame && presentation) {
    if (frame.detailIndex >= 0) {
      parts.push('参考图 ' + (frame.detailIndex + 1) + '（取自图 ' + (frame.index + 1) + '）');
    } else if (presentation.inputs[frame.index]) {
      parts.push('参考图 ' + (frame.index + 1) + ' · ' + garmentViewLabel(presentation.inputs[frame.index]!));
    }
  }
  return parts.join(' · ');
}
export function outputsOf(task: CommerceTask, size?: Blob): Output[] {
  const { rows } = listingProgress(task);
  const order =
    task.apparel?.modules.map((m) => (m.kind === 'rendered' ? 'size' : m.slotId)) ??
    task.slots.map((s) => s.id);
  return order.map((id, index) => {
    if (id === 'size') return { id, index, label: '尺码与面料信息', size };
    const row = rows.find((r) => r.slot.id === id)!;
    const suffix =
      row.slot.outputSpec === 'desktop' ? ' · 桌面' : row.slot.outputSpec === 'mobile' ? ' · 移动' : '';
    return { ...row, index, id, label: row.slot.role + suffix };
  });
}
export async function resultReference(gateway: CommerceGateway, task: CommerceTask, output: Output) {
  if (!output.slot || !output.image) throw Error('只能使用有效成图作参考。');
  if (isListingSet(task)) return readReferenceFile(gateway, task, output.slot, output.image.generationId);
  const file = await gateway.promote(task.id, {
    requestId: crypto.randomUUID(),
    generationId: output.image.generationId,
  });
  const blob = await originalBlob(gateway, file.id);
  return new File([blob], file.name, { type: file.mimeType });
}
async function single(gateway: CommerceGateway, task: CommerceTask, item: Output, format: Format) {
  if (item.size) {
    if (format === 'png') return item.size;
    const image = await createImageBitmap(item.size);
    const canvas = document.createElement('canvas');
    try {
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      return encodeCanvas(canvas, format);
    } finally {
      image.close();
    }
  }
  if (!item.image || !item.slot) throw Error('图片尚未完成，无法导出。');
  if (gateway instanceof HttpCommerceGateway)
    return gateway.downloadFile(task.id, {
      requestId: crypto.randomUUID(),
      revision: task.revision,
      mode: 'single',
      format,
      frames: {
        [item.slot.id]: item.frame ?? garmentDefaultFrame(task.apparel, item.slot, task.brief.description),
      },
      selections: [{ slotId: item.slot.id, generationId: item.image.generationId }],
    });
  const result = await gateway.assetUrl?.(item.image.generationId);
  if (!result?.url || result.expired) throw Error('图片已过期。');
  const response = await fetch(result.url, { credentials: 'omit' });
  if (!response.ok) throw Error('读取图片失败。');
  return response.blob();
}

const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let j = 0; j < 8; j++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c;
});
async function checksum(blob: Blob) {
  let crc = 0xffffffff;
  for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = table[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export async function archive(files: { name: string; blob: Blob }[]) {
  const chunks: BlobPart[] = [],
    directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const { name, blob } of files) {
    const { local, central } = zipEntryHeaders(name, blob.size, offset, await checksum(blob));
    chunks.push(local, blob);
    directory.push(central);
    offset += local.length + blob.size;
  }
  return new Blob([...chunks, ...zipDirectory(directory, offset)], { type: 'application/zip' });
}
export async function stitch(blobs: Blob[], format: Format) {
  const images: ImageBitmap[] = [];
  try {
    for (const blob of blobs) images.push(await createImageBitmap(blob));
    const canvas = document.createElement('canvas');
    const width = Math.min(...images.map((img) => img.width));
    const heights = images.map((img) => Math.round((width * img.height) / img.width));
    const height = heights.reduce((sum, h) => sum + h, 0);
    if (!width || !height || height > 16000 || height * width > 32000000)
      throw Error('长图超出版面，请减少模块或打包下载。');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    let y = 0;
    images.forEach((img, i) => {
      ctx.drawImage(img, 0, y, width, heights[i]!);
      y += heights[i]!;
    });
    return await encodeCanvas(canvas, format);
  } finally {
    images.forEach((img) => img.close());
  }
}

export async function download(
  gateway: CommerceGateway,
  task: CommerceTask,
  items: Output[],
  mode: 'zip' | 'single' | 'long',
  format: Format,
) {
  const ready = items.filter(usable);
  if (!ready.length) throw Error('当前没有可交付的图片。');
  if (mode === 'long' && ready.some((item) => item.frame?.fit === 'original'))
    throw Error('拼长图前请将原画幅改回成品画幅。');
  if (mode === 'long' && new Set(ready.map((item) => item.slot?.outputSpec)).size > 1)
    throw Error('请选择同一种 A+ 规格。');
  if (!task.apparel) {
    await downloadCommerceFile(
      gateway,
      task,
      ready.map((item) => item.id),
      mode,
      format,
      undefined,
      undefined,
      Object.fromEntries(ready.map((o) => [o.id, o.frame ?? { fit: 'contain' }])),
    );
    return;
  }
  const files = [];
  for (const item of ready) {
    files.push({
      blob: await single(gateway, task, item, mode === 'long' ? 'png' : format),
      name: numberOf(item.index) + '-' + item.label + '.' + format,
    });
  }
  const blob =
    mode === 'zip'
      ? await archive(files)
      : mode === 'long'
        ? await stitch(
            files.map((f) => f.blob),
            format,
          )
        : files[0]!.blob;
  if (gateway instanceof HttpCommerceGateway) gateway.assertOwnerCurrent();
  saveFile(
    blob,
    mode === 'zip' ? '服装商品图.zip' : mode === 'long' ? '服装商品图-长图.' + format : files[0]!.name,
  );
}
