import { spawn } from "node:child_process";
import { imageMemory } from "./image-memory";
import { join, isAbsolute } from "node:path";
import { ApiRouteError } from "../api-error";
import { InvalidRaster, type RasterHeader } from "../images/raster-header";

export const isolatedRaster = () =>
  process.env.ZIMAGE_BACKEND === "native" && !!process.env.ZIMAGE_NATIVE_PYTHON;
const MiB = 1024 * 1024;

export function imageCapacityError() {
  return new ApiRouteError({
    code: "service_not_ready",
    status: 503,
    retryable: true,
    message: "图片处理资源暂时不足，请稍后重试。",
  });
}

export function canDecode(
  extraMiB: number,
  usedMiB: number,
  budget: number,
  available: number,
) {
  return (
    [extraMiB, usedMiB, budget, available].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) &&
    available >= extraMiB + 225 &&
    usedMiB + extraMiB < budget - 8
  );
}

// This limit is set only on the small shared Linux host. Check before collecting
// a multipart request and again before a full decode. Do not consume the RAM
// reserved for the other services, even when the API's own cgroup is below max.
// Route chunks have independent module caches. Throttle expensive recovery
// for the entire API process, including other panels in the same ZIP.
const shared = globalThis as typeof globalThis & {
  __zimagePanelReclaimAt?: number;
};
const recoveryIntervalMs = 2_000;

function hasImageCapacity(extraMiB: number, releaseIdle?: () => void) {
  const budget = process.env.ZIMAGE_NATIVE_API_MIB;
  if (process.env.ZIMAGE_BACKEND !== "native" || !budget) return true;
  try {
    const limit = Number(budget);
    const { used, available } = imageMemory();
    if (canDecode(extraMiB, used, limit, available)) return true;
    // Only a serialized render may opt in. Never weaken the admission
    // limit, discount file cache, or trigger GC for an impossible decode.
    const collect = globalThis.gc;
    const now = performance.now();
    if (
      !releaseIdle ||
      typeof collect !== "function" ||
      !canDecode(extraMiB, 0, limit, available) ||
      !Number.isFinite(used) ||
      used < 0 ||
      used + extraMiB - (limit - 8) > 64 ||
      now - (shared.__zimagePanelReclaimAt ?? -Infinity) < recoveryIntervalMs
    )
      return false;
    shared.__zimagePanelReclaimAt = now;
    releaseIdle();
    collect();
    const fresh = imageMemory();
    return canDecode(extraMiB, fresh.used, limit, fresh.available);
  } catch {
    /* refuse large allocations if accounting or reclamation is unavailable */
  }
  return false;
}

export function requireImageCapacity(
  extraMiB: number,
  releaseIdle?: () => void,
) {
  if (!hasImageCapacity(extraMiB, releaseIdle)) throw imageCapacityError();
}

type Tool = "validate" | "logo" | "analysis" | "sample";
export function imageWorkMiB(
  action: Tool,
  header: RasterHeader,
  inputSize: number,
  maximum: number,
) {
  // PNG is decoded into a single four-byte raster. WebP and JPEG can use
  // additional codec buffers. JPEG validation uses reduced IDCT.
  const scale =
    action === "validate" && header.format === "jpeg"
      ? 2
      : header.format === "webp"
        ? 9
        : header.format === "png"
          ? 4
          : 5;
  return (
    21 +
    Math.ceil(
      (inputSize + header.width * header.height * scale + maximum * 2) / MiB,
    )
  );
}

// The codec and Pillow share neither a full frame nor application
// credentials. Budget both processes, bounded stripes, compressed file
// pages/metadata and the two copies of the sampled output.
export function jpegBandMiB(inputSize: number, maximum: number) {
  return 38 + Math.ceil((3 * inputSize + 2 * maximum) / MiB);
}

export async function runImageTool(
  action: Tool,
  input: Uint8Array,
  header: RasterHeader,
  maximum: number,
  options: { seed?: string; grids?: number[][][]; side?: number } = {},
) {
  const binary = process.env.ZIMAGE_NATIVE_PYTHON;
  if (!isolatedRaster() || !binary || !isAbsolute(binary))
    throw imageCapacityError();
  if (!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > 4 * MiB)
    throw imageCapacityError();
  // Choose one decoder before dispatch, inside the existing global slot.
  // An unsuccessful or timed-out child must never trigger a second decode.
  const work = imageWorkMiB(action, header, input.byteLength, maximum);
  let decoder: string | undefined;
  if (!hasImageCapacity(work)) {
    decoder = process.env.ZIMAGE_NATIVE_DJPEG;
    // Reverse rows and transposes need a disk-backed tile and two bounded
    // Pillow strips. Keep the larger reservation off the forward-only path.
    const rotated = header.orientation > 2;
    const bands = jpegBandMiB(input.byteLength, maximum) + (rotated ? 16 : 0);
    if (
      action !== "sample" ||
      header.format !== "jpeg" ||
      !header.jpegBands ||
      !Number.isInteger(header.orientation) ||
      header.orientation < 1 ||
      header.orientation > 8 ||
      (rotated && header.width * header.height > 16_000_000) ||
      !decoder ||
      !isAbsolute(decoder) ||
      bands >= work
    )
      throw imageCapacityError();
    requireImageCapacity(bands);
  }
  const msg =
    JSON.stringify({
      ...header,
      action,
      size: input.byteLength,
      ...options,
      streamJPEG: !!decoder,
    }) + "\n";
  if (Buffer.byteLength(msg) > 32767) throw imageCapacityError();
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      binary,
      ["-I", "-B", join(process.cwd(), "scripts", "native-raster.py")],
      {
        // Do not pass DB, provider, proxy, SMTP or application secrets to codecs.
        env: {
          NODE_ENV: "production",
          LC_ALL: "C",
          MALLOC_ARENA_MAX: "1",
          ...(decoder && { ZIMAGE_NATIVE_DJPEG: decoder }),
        },
        stdio: ["pipe", "pipe", "ignore"],
        detached: !!decoder,
      },
    );
    // A streamed decode owns a separate process group. A plain spawn
    // timeout would only terminate Python and could leave the codec running.
    const stop = () => {
      if (decoder && child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
          return;
        } catch {
          /* fall through if the group already exited */
        }
      }
      child.kill("SIGKILL");
    };
    const deadline = setTimeout(stop, 18000);
    deadline.unref();
    const chunks: Buffer[] = [];
    let bytes = 0,
      writeError = false;
    child.stdin.on("error", () => {
      writeError = true;
    });
    child.on("error", () => {
      clearTimeout(deadline);
      reject(imageCapacityError());
    });
    child.stdout.on("error", () => {
      writeError = true;
      stop();
    });
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maximum) {
        stop();
        return;
      }
      chunks.push(chunk);
    });
    child.once("close", (code) => {
      clearTimeout(deadline);
      if (bytes > maximum) reject(new Error("analysis_image_too_large"));
      else if (code === 65) reject(new InvalidRaster("invalid"));
      else if (code !== 0 || !bytes || writeError) reject(imageCapacityError());
      else
        resolve(
          chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, bytes),
        );
    });
    child.stdin.write(msg);
    child.stdin.end(input);
  });
}
