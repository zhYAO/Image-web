import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { filledSizeRows, hasSizing, sizingSchema, type Sizing, type CommerceGateway } from '@zimage/domain';

export type SizeData = Sizing & { productName?: string; color?: string };
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export function encodeCanvas(canvas: HTMLCanvasElement, format: 'jpg' | 'png' = 'png') {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(Error('图片导出失败，请缩小版面后重试。'));
      },
      format === 'jpg' ? 'image/jpeg' : 'image/png',
      0.95,
    ),
  );
}
export async function originalBlob(gateway: CommerceGateway, id: string) {
  for (const refresh of [false, true]) {
    const source = await gateway.referenceUrl?.(id, refresh);
    if (source?.expired || !source?.url) throw Error('原图已过期，请补传服装照片再排版。');
    const local = gateway instanceof HttpCommerceGateway && gateway.localReference(id, source.url);
    if (local) return local;
    const response = await fetch(source.url, {
      credentials: 'omit',
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined);
    if (response?.ok) return response.blob();
  }
  throw Error('无法读取原图，请重试或补传照片。');
}

const width = 1200,
  padding = 64,
  usable = width - 2 * padding;
const oversize = () => Error('内容超过尺码图版面，请精简列名、行数或说明后重试。');
const font = (size: number, bold = false) =>
  `${bold ? 600 : 400} ${size}px "PingFang SC","Microsoft YaHei",sans-serif`;
const ink = '#272430',
  muted = '#575360';
function wrapped(ctx: CanvasRenderingContext2D, text: string, limit: number) {
  const result: string[] = [];
  for (const part of text.trim().split(/\r?\n/)) {
    let line = '';
    for (const item of new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(part)) {
      const value = item.segment;
      if (ctx.measureText(value).width > limit) throw oversize();
      if (ctx.measureText(line + value).width > limit) {
        result.push(line);
        line = '';
      }
      line += value;
    }
    result.push(line);
  }
  return result;
}

/** A single layout pass for the editor, result preview, individual file, archive and long image. */
export async function renderSize(data: SizeData, source: Blob, format: 'jpg' | 'png' = 'png') {
  if (!hasSizing(data)) throw Error('请填写尺码或面料。');
  if (!sizingSchema.safeParse(data).success) throw Error('请检查尺码列名、单位和填写内容。');
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw Error('浏览器暂时无法排版，请刷新后重试。');
  const ctx = context;
  const lines: Array<() => void> = [];
  let y = 560;
  function text(value: string | undefined, size: number, bold = false, color = ink) {
    if (!value?.trim()) return;
    const style = font(size, bold);
    ctx.font = style;
    for (const row of wrapped(ctx, value, usable)) {
      const top = y;
      lines.push(() => {
        ctx.font = style;
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.fillText(row, padding, top);
      });
      y += Math.ceil(size * 1.55);
    }
    y += 14;
  }
  text([data.productName?.trim(), data.color?.trim()].filter(Boolean).join('　·　'), 38, true);
  text(data.sku?.trim() ? '款号　' + data.sku.trim() : '', 30, false, muted);
  const rows = filledSizeRows(data);
  if (rows.length) {
    text('尺码指南', 60, true);
    const columns = data.sizeColumns.filter((c) => rows.some((row) => row[c.key]?.trim()));
    const columnWidth = usable / columns.length;
    const size = columns.length > 9 ? 24 : columns.length > 6 ? 28 : 32;
    const step = Math.ceil(size * 1.4);
    const tableRow = (cells: string[], header = false) => {
      const style = font(size, header);
      ctx.font = style;
      const values = cells.map((v) => wrapped(ctx, v, columnWidth - 16));
      const count = Math.max(...values.map((c) => c.length));
      if (count > 6) throw oversize();
      const height = count * step + 48,
        top = y;
      lines.push(() => {
        ctx.font = style;
        if (header) {
          ctx.fillStyle = '#f5f4f9';
          ctx.fillRect(padding, top, usable, height);
        }
        ctx.fillStyle = header ? ink : '#e6e3ec';
        ctx.fillRect(padding, top, usable, header ? 4 : 2);
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        values.forEach((cell, i) =>
          cell.forEach((line, j) =>
            ctx.fillText(
              line,
              padding + columnWidth * (i + 0.5),
              top + (height - cell.length * step) / 2 + j * step + 4,
            ),
          ),
        );
      });
      y += height;
    };
    tableRow(
      columns.map((c) => c.label.trim() + (c.unit?.trim() ? '\n(' + c.unit.trim() + ')' : '')),
      true,
    );
    rows.forEach((row) => tableRow(columns.map((c) => row[c.key] ?? '')));
    const bottom = y;
    lines.push(() => {
      ctx.fillStyle = ink;
      ctx.fillRect(padding, bottom, usable, 3);
    });
    y += 48;
  }
  if (data.fabric?.trim()) {
    text('面料', 40, true);
    text(data.fabric, 34);
  }
  if (data.care?.trim()) {
    text('洗护', 40, true);
    text(data.care, 34);
  }
  if (y + padding > 10000) throw oversize();
  canvas.width = width;
  canvas.height = Math.ceil(y + padding);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const image = await createImageBitmap(source);
  try {
    const scale = Math.max(width / image.width, 490 / image.height);
    const sw = width / scale,
      sh = 490 / scale;
    ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, 0, 0, width, 490);
  } finally {
    image.close();
  }
  ctx.textBaseline = 'top';
  lines.forEach((draw) => draw());
  return encodeCanvas(canvas, format);
}
