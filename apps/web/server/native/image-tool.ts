import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { ApiRouteError } from "../api-error";
import { InvalidRaster, type RasterHeader } from "../images/raster-header";

export const isolatedRaster = () =>
  process.env.ZIMAGE_BACKEND === "native" && !!process.env.ZIMAGE_NATIVE_PYTHON;
const MiB = 1024 * 1024;

function busy() {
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

// RSS includes shared libraries and misses child processes. On the managed
// hosts read the same cgroup counter used to enforce the unit's MemoryMax.
function memoryInUseMiB() {
  const unit =
    /^0::\/system\.slice\/(zimage-native(?:-qa)?(?:-worker)?\.service)$/m.exec(
      readFileSync("/proc/self/cgroup", "ascii"),
    )?.[1];
  if (!unit) return process.memoryUsage.rss() / MiB;
  const bytes = readFileSync(
    `/sys/fs/cgroup/system.slice/${unit}/memory.current`,
    "ascii",
  ).trim();
  return /^\d+$/.test(bytes) && Number(bytes) > 0 ? Number(bytes) / MiB : NaN;
}

// This limit is set only on the small shared Linux host. Check before collecting
// a multipart request and again before a full decode. Do not consume the RAM
// reserved for the other services, even when the API's own cgroup is below max.
export function requireImageCapacity(extraMiB: number) {
  const budget = process.env.ZIMAGE_NATIVE_API_MIB;
  if (process.env.ZIMAGE_BACKEND !== "native" || !budget) return;
  try {
    const available =
      Number(
        /^MemAvailable:\s+(\d+) kB$/m.exec(
          readFileSync("/proc/meminfo", "ascii"),
        )?.[1],
      ) / 1024;
    if (canDecode(extraMiB, memoryInUseMiB(), Number(budget), available))
      return;
  } catch {
    /* refuse large allocations if accounting is unavailable */
  }
  throw busy();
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

const shared = globalThis as typeof globalThis & {
  __nativeDecoder?: { tail: Promise<void>; pending: number };
};
const queue = (shared.__nativeDecoder ??= {
  tail: Promise.resolve(),
  pending: 0,
});

// A second child can otherwise pass admission before the kernel has charged
// the first one's raster. Bound the wait list as it retains source buffers.
export async function withDecoderSlot<T>(run: () => Promise<T>): Promise<T> {
  if (
    !process.env.ZIMAGE_NATIVE_API_MIB ||
    process.env.ZIMAGE_BACKEND !== "native"
  )
    return run();
  if (queue.pending >= 2) throw busy();
  queue.pending++;
  const next = queue.tail.then(run);
  queue.tail = next.then(
    () => {},
    () => {},
  );
  try {
    return await next;
  } finally {
    queue.pending--;
  }
}

export async function runImageTool(
  action: Tool,
  input: Uint8Array,
  header: RasterHeader,
  maximum: number,
  options: { seed?: string; grids?: number[][][]; side?: number } = {},
) {
  const binary = process.env.ZIMAGE_NATIVE_PYTHON;
  if (!isolatedRaster() || !binary || !isAbsolute(binary)) throw busy();
  const work = imageWorkMiB(action, header, input.byteLength, maximum);
  const msg =
    JSON.stringify({ ...header, action, size: input.byteLength, ...options }) +
    "\n";
  if (Buffer.byteLength(msg) > 32767 || maximum > 4 * MiB) throw busy();
  return withDecoderSlot(() => {
    requireImageCapacity(work);
    return new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        binary,
        ["-I", "-B", join(process.cwd(), "scripts", "native-raster.py")],
        {
          // Do not pass DB, provider, proxy, SMTP or application secrets to codecs.
          env: { NODE_ENV: "production", LC_ALL: "C", MALLOC_ARENA_MAX: "1" },
          stdio: ["pipe", "pipe", "ignore"],
          timeout: 18000,
          killSignal: "SIGKILL",
        },
      );
      const chunks: Buffer[] = [];
      let bytes = 0,
        writeError = false;
      child.stdin.on("error", () => {
        writeError = true;
      });
      child.on("error", () => reject(busy()));
      child.stdout.on("error", () => {
        child.kill("SIGKILL");
        reject(busy());
      });
      child.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maximum) {
          child.kill("SIGKILL");
          return;
        }
        chunks.push(chunk);
      });
      child.once("close", (code) => {
        if (bytes > maximum) reject(new Error("analysis_image_too_large"));
        else if (code === 65) reject(new InvalidRaster("invalid"));
        else if (code !== 0 || !bytes || writeError) reject(busy());
        else
          resolve(
            chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, bytes),
          );
      });
      child.stdin.write(msg);
      child.stdin.end(input);
    });
  });
}
