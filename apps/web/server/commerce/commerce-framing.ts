import type { CommerceFrame } from '@zimage/domain';
import type { RasterPixels } from '../images/raster-codecs.mjs';
import { fitCoverRaster, fitInsideRaster, whiteRaster } from '../images/raster-engine';

// A rendering choice for the current apparel macro, never a request field.
export type RenderFrame = CommerceFrame & { protectDetailEdges?: boolean };

/** Extend only the edge tones. Increasing the blur toward the outside avoids
 * mirroring a label, inventing a second product, or stretching the source. */
function extendEdge(
  canvas: RasterPixels,
  image: RasterPixels,
  left: number,
  top: number,
  side: -1 | 1,
  protectDetailEdges: boolean,
) {
  const vertical = canvas.width !== image.width;
  const length = vertical ? image.height : image.width;
  const offset = vertical ? left : top;
  const extent = vertical ? image.width : image.height;
  const start = side === -1 ? offset : offset + extent - 1;
  const gap = side === -1 ? offset : (vertical ? canvas.width : canvas.height) - start - 1;
  if (gap <= 0) return;
  const address = (a: number, b: number) => 4 * (vertical ? b * canvas.width + a : a * canvas.width + b);
  const sums = new Uint32Array((length + 1) * 4);
  // A hard change over a few pixels can be a thread, weave or silhouette.
  // Blurring it outward grows a visible wedge. Keep this one margin white
  // instead, leaving the entire fitted source and the opposite side intact.
  const edgeWindow = 4;
  const maxToneChange = 24;
  for (let i = 0; i < length; ++i) {
    const src = address(start, i);
    if (protectDetailEdges) {
      for (let j = Math.max(0, i - edgeWindow); j < i; ++j) {
        const neighbor = address(start, j);
        for (let c = 0; c < 3; ++c) {
          if (Math.abs(canvas.data[src + c]! - canvas.data[neighbor + c]!) > maxToneChange) return;
        }
      }
    }
    for (let c = 0; c < 4; ++c) {
      sums[4 * (i + 1) + c] = sums[4 * i + c]! + canvas.data[src + c]!;
    }
  }
  for (let distance = 1; distance <= gap; ++distance) {
    const blur = Math.ceil(distance * 0.85);
    for (let i = 0; i < length; ++i) {
      const lo = Math.max(0, i - blur),
        hi = Math.min(length, i + blur + 1);
      const dst = address(start + side * distance, i);
      for (let c = 0; c < 4; ++c) {
        canvas.data[dst + c] = (sums[hi * 4 + c]! - sums[lo * 4 + c]!) / (hi - lo);
      }
    }
  }
}

export function frameCommerceRaster(
  source: RasterPixels,
  target: { width: number; height: number },
  frame: RenderFrame,
) {
  const { width, height } = target;
  if (frame.fit === 'cover') return fitCoverRaster(source, width, height, frame);
  if (frame.fit === 'detail') {
    // A 2:3 source on a 3:4 proof needs 5.56% removed at each end.
    // Never sacrifice a larger band or trim the silhouette of a transparent item.
    // Check the larger half of the actual, rounded crop used by fitCoverRaster.
    const scale = Math.max(width / source.width, height / source.height);
    const withinLimit = (sourceSize: number, targetSize: number) => {
      const scaled = Math.ceil(sourceSize * scale);
      return Math.ceil((scaled - targetSize) / 2) * 100 <= 6 * scaled;
    };
    if (
      source.width * height !== source.height * width &&
      withinLimit(source.width, width) &&
      withinLimit(source.height, height) &&
      !source.data.some((v, i) => i % 4 === 3 && v < 255)
    )
      return fitCoverRaster(source, width, height, { x: 0.5, y: 0.5 });
  }
  const image = fitInsideRaster(source, width, height);
  if (image.width === width && image.height === height) return image;
  const canvas = whiteRaster(width, height);
  const transparent = image.data.some((v, i) => i % 4 === 3 && v < 255);
  if (transparent) canvas.data.fill(0);
  const left = Math.floor((width - image.width) / 2),
    top = Math.floor((height - image.height) / 2);
  for (let y = 0; y < image.height; y++) {
    canvas.data.set(
      image.data.subarray(4 * y * image.width, 4 * (y + 1) * image.width),
      4 * ((top + y) * width + left),
    );
  }
  if (transparent) return canvas;
  const protect = frame.fit === 'contain' && !!frame.protectDetailEdges;
  extendEdge(canvas, image, left, top, -1, protect);
  extendEdge(canvas, image, left, top, 1, protect);
  return canvas;
}
