import assets from '../../build/commerce-type-assets.json';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { captionLines, captionUnits, type CommerceCaption, type CommerceFrame } from '@zimage/domain';
import { compositeOnWhite, whiteRaster } from '../images/raster-engine';
import type { RasterPixels } from '../images/raster-codecs.mjs';
import { frameCommerceRaster } from './commerce-framing';

// The standalone server and web tests both start in apps/web. Reuse the
// exact files Next traces, without looking outside the packaged release.
const loadAsset = (asset: string) => readFile(path.resolve(process.cwd(), asset));
let initialization: Promise<void> | undefined;
let fontFiles: Promise<Uint8Array[]> | undefined;
async function resources() {
  const { Resvg, initWasm } = await import('@resvg/resvg-wasm');
  initialization ??= loadAsset(assets.wasm)
    .then((bytes) => initWasm(bytes))
    .catch((error) => {
      initialization = undefined;
      throw error;
    });
  await initialization;
  fontFiles ??= Promise.all([loadAsset(assets.latinChinese), loadAsset(assets.arabic)])
    .then((files) => files.map((file) => new Uint8Array(file)))
    .catch((e) => {
      fontFiles = undefined;
      throw e;
    });
  return { Resvg, fontBuffers: await fontFiles };
}
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Only text nodes are variable. No external assets, HTML, SVG fragments,
 * system fonts or remote glyph fallback. Both fonts ship with their OFL. */
async function renderTitle(text: string, width: number, height: number, ink: string, background: string) {
  const { Resvg, fontBuffers } = await resources();
  const lines = captionLines(text);
  const maxUnits = Math.max(
    1,
    ...lines.map((line) => Array.from(line).reduce((n, c) => n + captionUnits(c), 0)),
  );
  const size = Math.floor(Math.min(52, (width * 0.85) / maxUnits, (height * 0.74) / (lines.length * 1.45)));
  if (size < 14) throw Error('文案放不下，请减少字数或拆分模块。');
  const body = lines
    .map((line, i) => {
      const y = height / 2 + (i - (lines.length - 1) / 2) * size * 1.45 + size * 0.33;
      const arabic = /[\u0600-\u06ff]/u.test(line);
      const family = arabic
        ? 'Noto Naskh Arabic, Noto Sans S Chinese'
        : 'Noto Sans S Chinese, Noto Naskh Arabic';
      return `<text x="${width / 2}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${arabic ? 400 : 500}" text-anchor="middle" fill="${ink}" xml:space="preserve">${escape(line)}</text>`;
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`;
  const renderer = new Resvg(svg, {
    font: { fontBuffers, defaultFontFamily: 'Noto Sans S Chinese' },
    background,
  });
  try {
    const box = renderer.innerBBox();
    try {
      if (
        !box ||
        box.x < 1 ||
        box.y < 1 ||
        box.x + box.width >= width - 1 ||
        box.y + box.height >= height - 1
      )
        throw Error('文案超出版面或缺少字形，请检查指定文字。');
    } finally {
      box?.free();
    }
    const image = renderer.render();
    try {
      return { width, height, data: new Uint8ClampedArray(image.pixels) };
    } finally {
      image.free();
    }
  } finally {
    renderer.free();
  }
}

export async function renderPanel(
  source: RasterPixels,
  target: { width: number; height: number },
  frame: CommerceFrame,
  caption?: CommerceCaption,
) {
  if (!caption) return frameCommerceRaster(source, target, frame);
  const { width, height } = target;
  const side =
    width > height * 2 || (caption.layout < 2 && width >= 900 && captionLines(caption.text).length < 3);
  const after = caption.layout % 2 === 1;
  const w = side ? Math.round(width * (width > height * 2 ? 0.37 : 0.36)) : width;
  const h = side ? height : Math.max(Math.round(height * 0.21), captionLines(caption.text).length * 31);
  const picture = frameCommerceRaster(
    source,
    { width: side ? width - w : width, height: side ? height : height - h },
    frame,
  );
  const label = await renderTitle(caption.text, w, h, '#202126', caption.layout >= 2 ? '#f0efeb' : '#faf9f6');
  const canvas = whiteRaster(width, height);
  compositeOnWhite(canvas, picture, !after && side ? w : 0, !after && !side ? h : 0);
  compositeOnWhite(canvas, label, after ? width - w : 0, after ? height - h : 0);
  return canvas;
}
