import { spawn } from "node:child_process";
import { createReadStream, read, type ReadStream } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { Readable } from "node:stream";
import { imageMemory } from "./image-memory";

// Multiple Next route bundles share this API process and its cgroup. Limit
// both the children and the number of descriptors held for optional advice.
type Queue = { tail: Promise<void>; pending: number };
const shared = globalThis as typeof globalThis & { __zimageFileAdvice?: Queue };

function managed() {
  return (
    process.env.ZIMAGE_BACKEND === "native" &&
    process.env.ZIMAGE_NATIVE_FILE_ADVICE === "1"
  );
}

async function releasePages(fd: number) {
  if (!Number.isInteger(fd) || fd < 3) return;
  const limit = Number(process.env.ZIMAGE_NATIVE_API_MIB);
  const { used, available } = imageMemory();
  // The small helper may use the render safety margin. It cannot be used
  // to justify admitting a render: those checks use measured memory.current.
  if (
    ![used, available, limit].every((n) => Number.isFinite(n) && n > 0) ||
    available < 228 ||
    used + 3 >= limit
  )
    return;
  // GNU dd with count=0 only advises the kernel about the open inode's
  // clean pages. Never pass the object path, object contents or credentials.
  await new Promise<void>((resolve) => {
    const child = spawn(
      "/usr/bin/dd",
      ["if=/proc/self/fd/3", "iflag=nocache", "count=0", "status=none"],
      {
        cwd: "/",
        env: { NODE_ENV: "production", LC_ALL: "C" },
        stdio: ["ignore", "ignore", "ignore", fd],
        timeout: 160,
        killSignal: "SIGKILL",
      },
    );
    // A failed spawn emits error then close. Keep the slot until close even
    // when a timeout or signal occurs.
    child.once("error", () => {
      /* best effort */
    });
    child.once("close", () => resolve());
  });
}

export async function closeStoredObject(file: FileHandle) {
  if (!managed()) return file.close();
  const queue = (shared.__zimageFileAdvice ??= {
    pending: 0,
    tail: Promise.resolve(),
  });
  if (queue.pending >= 16) return file.close();
  // A stalled child must not keep an upload transaction or file open.
  // Retain its slot until close, but skip expired requests in the queue.
  queue.pending++;
  let active = true;
  const task = (queue.tail = queue.tail
    .then(() => {
      if (active) return releasePages(file.fd);
    })
    .catch(() => {
      /* accounting and advisory failures never invalidate an object */
    })
    .finally(() => {
      queue.pending--;
    }));
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 200);
      }),
    ]);
  } finally {
    active = false;
    clearTimeout(timer);
    await file.close();
  }
}

export async function storedObjectStream(
  file: FileHandle,
  signal?: AbortSignal,
) {
  let input: ReadStream | undefined;
  try {
    // The signal can trip during the preceding database query or open.
    // Passing an already-aborted signal to Readable.toWeb can emit an
    // unhandled error before an adapter is attached.
    signal?.throwIfAborted();
    input = managed()
      ? createReadStream("", {
          fd: file.fd,
          signal,
          fs: {
            read,
            // Invoked once after the final read (also on cancellation/error).
            // The FileHandle owns the descriptor until advice has finished.
            close(_fd: number, done: (error: Error | null) => void) {
              closeStoredObject(file).then(() => done(null), done);
            },
          },
        })
      : file.createReadStream({ signal });
    return Readable.toWeb(input) as ReadableStream<Uint8Array>;
  } catch (error) {
    if (input) input.destroy();
    else await file.close();
    throw error;
  }
}
