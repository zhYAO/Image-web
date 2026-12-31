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
    if (
      available >= extraMiB + 225 &&
      process.memoryUsage.rss() / MiB + extraMiB < Number(budget) - 8
    )
      return;
  } catch {
    /* refuse large allocations if accounting is unavailable */
  }
  throw busy();
}

type Tool = "validate" | "logo" | "analysis" | "sample";
export async function runImageTool(
  action: Tool,
  input: Uint8Array,
  header: RasterHeader,
  maximum: number,
  options: { seed?: string; grids?: number[][][]; side?: number } = {},
) {
  const binary = process.env.ZIMAGE_NATIVE_PYTHON;
  if (!isolatedRaster() || !binary || !isAbsolute(binary)) throw busy();
  const jpeg = header.format === "jpeg";
  const scale =
    action === "validate" && jpeg ? 2 : header.format === "webp" ? 9 : 5;
  const work =
    21 +
    Math.ceil(
      (input.byteLength + header.width * header.height * scale + maximum * 2) /
        MiB,
    );
  requireImageCapacity(work);
  const msg =
    JSON.stringify({ ...header, action, size: input.byteLength, ...options }) +
    "\n";
  if (Buffer.byteLength(msg) > 32767 || maximum > 4 * MiB) throw busy();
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
}
