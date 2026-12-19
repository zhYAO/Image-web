import { Blob as BinaryBlob } from 'node:buffer';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommerceGateway } from '@zimage/domain';
import {
  archive,
  stitch,
  download,
  outputsOf,
  resultReference,
} from '@/features/commerce/workbench/delivery';
import { originalBlob, renderSize, type SizeData } from '@/features/commerce/workbench/sizing';
import { completed, draft, id } from './workbench-fixtures';
import { createTestGateway } from './workspace-test-fixtures';

function surface(widths = 18) {
  const calls = {
    fillRect: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    measureText: (value: string) => ({ width: Array.from(value).length * widths }),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    calls as unknown as CanvasRenderingContext2D,
  );
  const dimensions: number[][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type,
  ) {
    dimensions.push([this.width, this.height]);
    callback(new Blob(['image'], { type }));
  });
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
  const close = vi.fn();
  const decode = vi.fn(async () => ({ width: 1200, height: 1500, close }));
  vi.stubGlobal('createImageBitmap', decode);
  return { ...calls, dimensions, close, decode };
}
function table(): SizeData {
  return {
    productName: '针织开衫',
    color: '白色',
    sku: 'C01',
    sizeColumns: [
      { key: 'size', label: '尺码' },
      { key: 'length', label: '衣长', unit: 'cm' },
      { key: 'sleeve', label: '袖长', unit: 'cm' },
    ],
    sizeRows: [
      { size: 'M', length: '62' },
      { size: '  ', sleeve: '' },
      { size: 'L', length: '66' },
    ],
    care: '阴干',
    fabric: '羊毛',
  };
}
afterEach(() => {
  Reflect.deleteProperty(document, 'fonts');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('V2.1 browser rendering and delivery', () => {
  it('T06 T20 trims empty rows and columns, honors units, and never draws missing information', async () => {
    const ctx = surface();
    const source = new Blob(['original']);
    const data = table();
    const png = await renderSize(data, source);
    expect(png.type).toBe('image/png');
    expect(ctx.dimensions[0]?.[0]).toBe(1200);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 505, 1200, 490, 0, 0, 1200, 490);
    expect(ctx.fillText.mock.calls.map(([line]) => line)).toEqual([
      '针织开衫　·　白色',
      '款号　C01',
      '尺码指南',
      '尺码',
      '衣长',
      '(cm)',
      'M',
      '62',
      'L',
      '66',
      '面料',
      '羊毛',
      '洗护',
      '阴干',
    ]);
    ctx.fillText.mockClear();
    const jpeg = await renderSize({ ...data, sizeRows: [], care: '' }, source, 'jpg');
    expect(jpeg.type).toBe('image/jpeg');
    expect(ctx.fillText.mock.calls.map(([line]) => line)).toEqual([
      '针织开衫　·　白色',
      '款号　C01',
      '面料',
      '羊毛',
    ]);
    expect(ctx.close).toHaveBeenCalledTimes(2);
  });
  it('T20 rejects a missing size and fabric or text outside the layout before decoding or encoding', async () => {
    const ctx = surface(32),
      source = new Blob();
    await expect(renderSize({ ...table(), sizeRows: [], fabric: '  ' }, source)).rejects.toThrow(
      '请填写尺码或面料',
    );
    await expect(renderSize({ ...table(), sizeRows: [], fabric: '长'.repeat(501) }, source)).rejects.toThrow(
      '请检查',
    );
    const columns = Array.from({ length: 12 }, (_, i) => ({ key: 'c' + i, label: '超长列名'.repeat(7) }));
    const row = Object.fromEntries(columns.map((c) => [c.key, '10']));
    await expect(renderSize({ sizeColumns: columns, sizeRows: [row] }, source)).rejects.toThrow(
      '超过尺码图版面',
    );
    expect(ctx.decode).not.toHaveBeenCalled();
    expect(ctx.dimensions).toEqual([]);
  });
  it('T07 stitches in saved order, sets a common width, and releases every bitmap on canvas failure', async () => {
    const ctx = surface();
    ctx.decode.mockResolvedValueOnce({ width: 600, height: 1100, close: ctx.close });
    const parts = [new Blob(['first']), new Blob(['second'])];
    const joined = await stitch(parts, 'jpg');
    expect(joined.type).toBe('image/jpeg');
    expect(ctx.dimensions).toEqual([[600, 1850]]);
    expect(ctx.drawImage.mock.calls.map((row) => row.slice(1))).toEqual([
      [0, 0, 600, 1100],
      [0, 1100, 600, 750],
    ]);
    expect(ctx.close).toHaveBeenCalledTimes(2);
    ctx.decode.mockResolvedValueOnce({ width: 1200, height: 15500, close: ctx.close });
    await expect(stitch(parts, 'png')).rejects.toThrow('长图超出');
    expect(ctx.close).toHaveBeenCalledTimes(4);
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce((callback) => callback(null));
    await expect(stitch(parts, 'png')).rejects.toThrow('图片导出失败');
    expect(ctx.close).toHaveBeenCalledTimes(6);
  });
  it('T07 writes a valid directory for partial exports without renumbering source modules', async () => {
    vi.stubGlobal('Blob', BinaryBlob);
    const files = ['02-版型.png', '05-尺码与面料信息.png'].map((name, i) => ({
      name,
      blob: new Blob(['png' + i]),
    }));
    const zip = await archive(files);
    const bytes = Buffer.from(await zip.arrayBuffer());
    expect(zip.type).toBe('application/zip');
    expect(bytes.readUInt32LE(14)).toBe(crc32(Buffer.from('png0')));
    expect(bytes.readUInt16LE(bytes.length - 12)).toBe(2);
    for (const f of files) expect(bytes.toString('utf8').split(f.name)).toHaveLength(3);
  });
  it('T12 renews a short-lived signature once but treats confirmed expiry as terminal', async () => {
    const commerce: CommerceGateway = createTestGateway().commerce;
    const original = id();
    const read = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('photo'));
    vi.stubGlobal('fetch', read);
    const sign = vi.fn().mockResolvedValue({ expired: false, url: 'https://test.invalid/photo' });
    commerce.referenceUrl = sign;
    expect((await originalBlob(commerce, original)).size).toBe(5);
    expect(sign.mock.calls).toEqual([
      [original, false],
      [original, true],
    ]);
    sign.mockResolvedValue({ expired: true });
    await expect(originalBlob(commerce, original)).rejects.toThrow('原图已过期');
    expect(sign).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it('T19 rejects mixed desktop and mobile exports before requesting files, and rejects a size sheet as an AI output', async () => {
    const form = draft('detail');
    form.detail.advanced = true;
    const task = completed(form);
    const all = outputsOf(task);
    const commerce: CommerceGateway = createTestGateway().commerce;
    const promote = vi.spyOn(commerce, 'promote');
    await expect(download(commerce, task, all, 'long', 'png')).rejects.toThrow('同一种 A+');
    await expect(download(commerce, task, [], 'single', 'png')).rejects.toThrow('没有可交付');
    await expect(
      resultReference(commerce, task, { id: 'size', label: '尺码', index: 0, size: new Blob() }),
    ).rejects.toThrow('只能使用有效成图');
    expect(promote).not.toHaveBeenCalled();
  });
});
