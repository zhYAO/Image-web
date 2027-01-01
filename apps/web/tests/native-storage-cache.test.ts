import { Blob as NodeBlob } from "node:buffer";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { fstatSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBucket, serveAsset } from "@/server/native/storage";

const { execute, memory, query } = vi.hoisted(() => ({
  execute: vi.fn(),
  memory: vi.fn(),
  query: vi.fn(),
}));
vi.mock("node:child_process", () => ({
  spawn: execute,
  default: { spawn: execute },
}));
vi.mock("@/server/native/image-memory", () => ({ imageMemory: memory }));
vi.mock("@/server/native/database", () => ({
  service: {},
  transaction: (_actor: unknown, fn: (db: object) => unknown) => fn({ query }),
}));

const bucket = nativeBucket("uploads");
const bytes = Buffer.alloc(512 * 1024 + 31, 47);
const path = [randomUUID(), randomUUID(), "sample.png"].join("/");
let root: string;
let id: string;
let metadata: { size: number; sha256: string };
let interrupted: AbortController | undefined;
const openAtDispatch: boolean[] = [];

function hint() {
  const child = new EventEmitter();
  queueMicrotask(() => child.emit("close", 0));
  return child;
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("Blob", NodeBlob);
  root = await mkdtemp(join(tmpdir(), "zi-storage-"));
  vi.stubEnv("ZIMAGE_BACKEND", "native");
  vi.stubEnv("ZIMAGE_NATIVE_API_MIB", "264");
  vi.stubEnv("ZIMAGE_NATIVE_FILE_ADVICE", "1");
  vi.stubEnv("ZIMAGE_STORAGE_ROOT", root);
  vi.stubEnv("ZIMAGE_PUBLIC_ORIGIN", "http://localhost:17982");
  vi.stubEnv("ZIMAGE_SIGNING_KEY", randomUUID());
  memory.mockReturnValue({ used: 220, available: 560 });
  execute.mockImplementation((_cmd, _args, options) => {
    openAtDispatch.push(fstatSync(options.stdio[3]).isFile());
    return hint();
  });
  openAtDispatch.length = 0;
  interrupted = undefined;
  query.mockImplementation((sql: string, args: unknown[]) => {
    if (sql.startsWith("insert into storage.objects")) {
      id = String(args[0]);
      metadata = args[3] as typeof metadata;
    }
    if (sql.startsWith("select id,name") && !sql.includes("for update")) {
      interrupted?.abort();
      return { rows: [{ id, name: path, metadata }] };
    }
    return { rowCount: 1, rows: [] };
  });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

async function store() {
  expect(
    (await bucket.upload(path, bytes, { contentType: "image/png" })).error,
  ).toBeNull();
  expect(
    Buffer.compare(await readFile(join(root, id.slice(0, 2), id)), bytes),
  ).toBe(0);
}
async function signed() {
  const link = await bucket.createSignedUrl(path, 45);
  return new Request(link.data!.signedUrl);
}

describe("native object cache on the managed API", () => {
  it("advises only the open object after write, blob, export and signed asset reads", async () => {
    await store();
    const blob = await bucket.download(path);
    expect(
      Buffer.compare(Buffer.from(await blob.data!.arrayBuffer()), bytes),
    ).toBe(0);
    const stream = await bucket.download(path).asStream();
    expect(
      Buffer.compare(
        Buffer.from(await new Response(stream.data!).arrayBuffer()),
        bytes,
      ),
    ).toBe(0);
    const response = await serveAsset(id, await signed());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(
      Buffer.compare(Buffer.from(await response.arrayBuffer()), bytes),
    ).toBe(0);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(4));
    expect(openAtDispatch).toEqual([true, true, true, true]);
    for (const [cmd, args, opts] of execute.mock.calls) {
      expect(cmd).toBe("/usr/bin/dd");
      expect(args).toEqual([
        "if=/proc/self/fd/3",
        "iflag=nocache",
        "count=0",
        "status=none",
      ]);
      expect(opts).toMatchObject({
        cwd: "/",
        timeout: 160,
        killSignal: "SIGKILL",
        stdio: ["ignore", "ignore", "ignore", expect.any(Number)],
      });
      expect(opts.env).toEqual({ NODE_ENV: "production", LC_ALL: "C" });
      expect(opts.shell).toBeFalsy();
    }
  });
});

describe("stored object stream lifecycle", () => {
  it("rejects cancellation during signing or opening without attaching a faulty stream", async () => {
    await store();
    const signedRequest = await signed();
    interrupted = new AbortController();
    vi.spyOn(signedRequest, "signal", "get").mockReturnValue(
      interrupted.signal,
    );
    const res = await serveAsset(id, signedRequest);
    expect(res.status).toBe(503);
    interrupted = new AbortController();
    const result = await bucket
      .download(path, undefined, { signal: interrupted.signal })
      .asStream();
    expect(result.data).toBeNull();
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("also closes partial, cancelled, aborted and corrupt reads", async () => {
    await store();
    const direct = await serveAsset(id, await signed());
    await direct.body!.cancel();
    const first = await bucket.download(path).asStream();
    const reader = first.data!.getReader();
    await reader.read();
    await reader.cancel();
    const controller = new AbortController();
    const second = await bucket
      .download(path, undefined, { signal: controller.signal })
      .asStream();
    const cancel = second.data!.getReader();
    await cancel.read();
    controller.abort();
    await expect(cancel.read()).rejects.toBeDefined();
    metadata.sha256 = "x".repeat(64);
    expect((await bucket.download(path)).data).toBeNull();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(5));
    expect(openAtDispatch).toEqual([true, true, true, true, true]);
  });
  it("does no extra work in unmanaged, non-native or worker environments", async () => {
    vi.stubEnv("ZIMAGE_NATIVE_FILE_ADVICE", undefined);
    await store();
    vi.stubEnv("ZIMAGE_NATIVE_FILE_ADVICE", "0");
    const stream = await bucket.download(path).asStream();
    expect((await new Response(stream.data!).arrayBuffer()).byteLength).toBe(
      bytes.length,
    );
    vi.stubEnv("ZIMAGE_NATIVE_FILE_ADVICE", "1");
    vi.stubEnv("ZIMAGE_BACKEND", "supabase");
    expect((await bucket.download(path)).error).toBeNull();
    expect(memory).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
  it("skips advice under pressure and proceeds after accounting and child failures", async () => {
    memory
      .mockReturnValueOnce({ used: 262, available: 500 })
      .mockReturnValueOnce({ used: 130, available: 201 })
      .mockReturnValueOnce({ used: NaN, available: 500 })
      .mockImplementationOnce(() => {
        throw new Error("no cgroup");
      });
    await store();
    for (let i = 0; i < 3; i++)
      expect((await bucket.download(path)).error).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    execute
      .mockImplementationOnce(() => {
        throw new Error("spawn failed");
      })
      .mockImplementationOnce(() => {
        const child = new EventEmitter();
        queueMicrotask(() => {
          child.emit("error", new Error("ENOENT"));
          child.emit("close", -2);
        });
        return child;
      });
    for (let i = 0; i < 3; i++)
      expect((await bucket.download(path)).error).toBeNull();
    expect(execute).toHaveBeenCalledTimes(3);
  });
  it("does not let a hung helper block a write, overlap another helper or reuse an expired fd", async () => {
    const child = new EventEmitter();
    execute.mockReturnValueOnce(child);
    await store();
    expect(execute).toHaveBeenCalledTimes(1);
    const reads = await Promise.all(
      Array.from({ length: 18 }, async () => await bucket.download(path)),
    );
    expect(reads.every((r) => r.error === null)).toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    child.emit("close", null, "SIGKILL");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect((await bucket.download(path)).error).toBeNull();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(openAtDispatch).toEqual([true]);
  });
});
