import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stageNativeExport } from "@/server/native/export";
import { solid, rgb } from "./raster-fixture";
import {
  zipCommerceImages,
  zipCommerceStream,
  stitchCommerceImages,
  stitchNativePng,
  stitchGeometry,
  prepareStitchSource,
} from "@/server/commerce/commerce-export";
import { getDrainState } from "@/server/lifecycle/request-lifecycle";

afterEach(() => vi.unstubAllEnvs());
const image = (n: number) => ({
  name: "商品/" + n + ".png",
  bytes: new Uint8Array(65537).fill(n),
});
const zip = (files: AsyncIterable<ReturnType<typeof image>>) =>
  zipCommerceStream(files);

describe("native export on the shared host", () => {
  it("finishes every entry before returning ordered ZIP bytes and never leaves a named file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "native-stage-test-"));
    try {
      vi.stubEnv("TMPDIR", dir);
      let rendered = 0;
      async function* files() {
        for (const i of [1, 2, 3, 4, 5]) {
          expect(await readdir(dir)).toEqual([]);
          rendered++;
          yield image(i);
        }
      }
      const body = await stageNativeExport(
        () => zip(files()),
        new AbortController().signal,
      );
      expect(rendered).toBe(5);
      const bytes = Buffer.from(await new Response(body).arrayBuffer());
      expect(bytes.equals(zipCommerceImages([1, 2, 3, 4, 5].map(image)))).toBe(
        true,
      );
      expect(await readdir(dir)).toEqual([]);
      expect(getDrainState().counters.activeExports).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("propagates a later selection failure instead of producing a partial download", async () => {
    const end = vi.fn();
    async function* files() {
      try {
        yield image(1);
        throw new Error("expired");
      } finally {
        end();
      }
    }
    await expect(
      stageNativeExport(() => zip(files()), new AbortController().signal),
    ).rejects.toThrow("expired");
    expect(end).toHaveBeenCalledOnce();
    expect(getDrainState().counters.activeExports).toBe(0);
  });
  it("closes on cancellation while staging and during delivery", async () => {
    const stop = new AbortController();
    const finished = vi.fn();
    async function* files() {
      try {
        yield image(1);
        stop.abort();
        yield image(2);
      } finally {
        finished();
      }
    }
    await expect(
      stageNativeExport(() => zip(files()), stop.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(finished).toHaveBeenCalledOnce();
    const body = await stageNativeExport(
      () => zip(files()),
      new AbortController().signal,
    );
    const r = body.getReader();
    expect((await r.read()).value?.length).toBeLessThanOrEqual(65536);
    await r.cancel();
    expect(getDrainState().counters.activeExports).toBe(0);
    await expect(
      stageNativeExport(() => zip(files()), stop.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
  it("streams a white RGB strip identical to stitched output, including alpha, padding and framing", async () => {
    const wide = await solid(
      400,
      210,
      "#113355",
      [[2, 18, 98, 150, "#fe8000"]],
      117,
    );
    const tall = await solid(
      220,
      330,
      "#211200",
      [[18, 3, 40, 77, "#00ffaa"]],
      56,
    );
    const panels = [
      { name: "01", ...prepareStitchSource(wide) },
      {
        name: "02",
        ...prepareStitchSource(tall, { width: 204, height: 272 }, undefined, {
          fit: "contain",
        }),
      },
      {
        name: "03",
        ...prepareStitchSource(
          tall,
          { width: 185, height: 180 },
          { x: 0.75, y: 0.8 },
        ),
      },
    ];
    const reference = await rgb(await stitchCommerceImages(panels, "png"));
    const stream = await stitchNativePng(panels, new AbortController().signal);
    const result = await rgb(
      Buffer.from(await new Response(stream).arrayBuffer()),
    );
    expect(result.info).toMatchObject({
      width: 400,
      height: 662,
      hasAlpha: false,
    });
    expect(result.data.equals(reference.data)).toBe(true);
    expect(() => stitchGeometry([{ width: 8000, height: 4501 }])).toThrow(
      "长图超过尺寸上限",
    );
  });
  it("rejects a bad later strip without emitting a partial native PNG", async () => {
    const first = {
      name: "01",
      ...prepareStitchSource(await solid(250, 221, "#332211")),
    };
    const corrupt = { ...first, bytes: new Uint8Array(20) };
    await expect(
      stitchNativePng([first, corrupt], new AbortController().signal),
    ).rejects.toThrow();
    const stop = new AbortController();
    stop.abort();
    await expect(stitchNativePng([first], stop.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("rejects an unaffordable long canvas before allocating or decoding a single panel", async () => {
    vi.stubEnv("ZIMAGE_BACKEND", "native");
    vi.stubEnv("ZIMAGE_NATIVE_API_MIB", "8");
    const panel = { ...image(0), width: 1056, height: 1408 };
    await expect(
      stitchCommerceImages([panel, panel, panel], "png"),
    ).rejects.toMatchObject({ status: 503, retryable: true });
  });
});
