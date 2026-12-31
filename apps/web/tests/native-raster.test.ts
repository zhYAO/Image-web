import { afterEach, describe, expect, it, vi } from "vitest";
import { imageWorkMiB, canDecode } from "@/server/native/image-tool";
import { withRasterWork } from "@/server/images/raster-engine";
import { validateReferenceUpload } from "@/server/assets/reference-upload-service";
import { measureSample } from "@/server/commerce-analysis/sample";
import { checkTransparentLogo } from "@/server/commerce/commerce-inputs";
import { solid, exifJpeg } from "./raster-fixture";

const python = process.env.ZIMAGE_TEST_PYTHON;
const enable = (path: string) => {
  vi.stubEnv("ZIMAGE_BACKEND", "native");
  vi.stubEnv("ZIMAGE_NATIVE_PYTHON", path);
};
const validate = (bytes: Buffer) =>
  validateReferenceUpload({
    bytes,
    size: bytes.length,
    name: "shirt.png",
    mimeType: "image/png",
  });
afterEach(() => vi.unstubAllEnvs());

it("fails closed without starting an unbounded fallback when the configured decoder is missing", async () => {
  const png = await solid(100, 80, "#882244");
  enable("/missing/zimage-native-python");
  await expect(validate(png)).rejects.toMatchObject({
    status: 503,
    retryable: true,
  });
});

it("admits the observed PNG at its measured cgroup usage while protecting reserved memory", () => {
  const png = {
    format: "png" as const,
    width: 3204,
    height: 4272,
    orientation: 1,
    hasAlpha: true,
  };
  const extra = imageWorkMiB("validate", png, 7037808, 2);
  expect(extra).toBeGreaterThan(73);
  expect(canDecode(extra, 162.3, 264, 329)).toBe(true);
  expect(canDecode(extra, 182, 264, 329)).toBe(false);
  expect(canDecode(extra, 142, 264, 292)).toBe(false);
  expect(canDecode(extra, NaN, 264, 500)).toBe(false);
  expect(canDecode(extra, 90, Infinity, 360)).toBe(false);
  expect(imageWorkMiB("sample", png, 7037808, 2600000)).toBeGreaterThan(extra);
  expect(
    imageWorkMiB("validate", { ...png, format: "webp" }, 7037808, 2),
  ).toBeGreaterThan(extra);
});

it("serializes native decoders under a memory limit and releases the slot on errors", async () => {
  enable("/isolated/test");
  vi.stubEnv("ZIMAGE_NATIVE_API_MIB", "264");
  const order: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = withRasterWork(async () => {
    order.push("start");
    await blocked;
    order.push("fail");
    throw new Error("bad image");
  });
  const second = withRasterWork(async () => {
    order.push("next");
    return 42;
  });
  await expect(withRasterWork(async () => 0)).rejects.toMatchObject({
    status: 503,
    retryable: true,
  });
  expect(order).toEqual(["start"]);
  release();
  await expect(first).rejects.toThrow("bad image");
  expect(await second).toBe(42);
  expect(order).toEqual(["start", "fail", "next"]);
  expect(await withRasterWork(async () => 9)).toBe(9);
});

describe.runIf(python)("isolated native image tool", () => {
  it("preserves full source metadata, logo transparency and analysis coordinates", async () => {
    const source = await solid(
      1120,
      908,
      "#ecf0fb",
      [[40, 40, 600, 600, "#bb2233"]],
      20,
    );
    const expected = await measureSample("owner", source);
    enable(python!);
    expect(await validate(source)).toEqual({
      width: 1120,
      height: 908,
      extension: "png",
    });
    expect(await measureSample("owner", source)).toEqual(expected);
    expect(await checkTransparentLogo(source)).toBe(true);
    expect(await checkTransparentLogo(await solid(10, 10, "#112233"))).toBe(
      false,
    );
    expect(
      await checkTransparentLogo(await solid(10, 10, "#112233", [], 0)),
    ).toBe(false);
    await expect(validate(source.subarray(0, -3))).rejects.toMatchObject({
      status: 400,
    });
  });
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "respects view, crop, identity and orientation %i",
    async (orientation) => {
      const bytes = await exifJpeg(
        await solid(523, 362, "#552277", [[7, 50, 240, 216, "#567fa7"]]),
        orientation,
      );
      const area = { x: 0.04, y: 0.17, w: 0.36, h: 0.68 };
      const expected = await measureSample("owner", bytes, area);
      enable(python!);
      expect(await measureSample("owner", bytes, area)).toEqual(expected);
      expect((await measureSample("other", bytes, area)).fingerprint).not.toBe(
        expected.fingerprint,
      );
    },
  );
});
