import { randomUUID } from "node:crypto";
import { open, statfs, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createDeflate } from "node:zlib";
import type { RasterPixels } from "../images/raster-codecs.mjs";
import {
  whiteRaster,
  compositeOnWhite,
  opaquePngHeader,
  opaqueRgbRows,
  pngChunk,
} from "../images/raster-engine";
import { imageCapacityError } from "./image-tool";

// Keep all-or-nothing downloads without retaining up to 32 encoded images.
// The managed service has a private /tmp. Unlink the empty file before any
// user bytes are written, so even a process crash leaves no named artifact.
export async function stageNativeExport(
  create: () => ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  signal.throwIfAborted();
  const directory = tmpdir();
  const { bsize, bavail } = await statfs(directory);
  const reserve = 512 * 1024 * 1024;
  const available = bsize * bavail - reserve;
  if (available <= 0) throw imageCapacityError();
  const path = join(directory, "zimage-export-" + randomUUID());
  const file = await open(path, "wx+", 0o600);
  try {
    await unlink(path);
    signal.throwIfAborted();
    const reader = create().getReader();
    let size = 0;
    let nextCheck = 4 * 1024 * 1024;
    try {
      while (true) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        size += value.byteLength;
        if (size > available) throw imageCapacityError();
        if (size >= nextCheck) {
          const disk = await statfs(directory);
          if (disk.bsize * disk.bavail - value.byteLength < reserve)
            throw imageCapacityError();
          nextCheck = size + 4 * 1024 * 1024;
        }
        await file.writeFile(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
    // The read stream owns the descriptor from here, including disconnects.
    const output = file.createReadStream({ start: 0, autoClose: true, signal });
    return Readable.toWeb(output, {
      strategy: { highWaterMark: 1 },
    }) as ReadableStream<Uint8Array>;
  } catch (error) {
    await file.close();
    if ((error as NodeJS.ErrnoException)?.code === "ENOSPC")
      throw imageCapacityError();
    throw error;
  }
}

// Preserve EC03's RGB layout, white compositing, left alignment and PNG
// filtering. Only one decoded panel and a strip of output rows are needed.
export function nativePanelPng(
  panels: AsyncIterable<RasterPixels>,
  width: number,
  height: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  async function* rows() {
    let written = 0;
    for await (const panel of panels) {
      if (panel.width > width || written + panel.height > height)
        throw new Error("invalid_image_dimensions");
      const stride = panel.width * 4;
      for (let y = 0; y < panel.height; y += 32) {
        signal.throwIfAborted();
        const count = Math.min(32, panel.height - y);
        const strip = whiteRaster(width, count);
        compositeOnWhite(
          strip,
          {
            width: panel.width,
            height: count,
            data: panel.data.subarray(y * stride, (y + count) * stride),
          },
          0,
          0,
        );
        yield opaqueRgbRows(strip);
        written += count;
      }
    }
    if (written !== height) throw new Error("invalid_image_dimensions");
  }
  async function* png() {
    yield opaquePngHeader(width, height);
    const compressed = Readable.from(rows(), {
      objectMode: false,
      signal,
    }).compose(createDeflate());
    for await (const part of compressed) yield pngChunk("IDAT", part);
    yield pngChunk("IEND", Buffer.alloc(0));
  }
  return Readable.toWeb(Readable.from(png(), { objectMode: false }), {
    strategy: { highWaterMark: 1 },
  }) as ReadableStream<Uint8Array>;
}
