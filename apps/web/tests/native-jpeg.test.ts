import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inspectRaster } from '@/server/images/raster-header';
import { RASTER_LIMITS } from '@/server/images/raster-engine';
import { canDecode, imageWorkMiB, jpegBandMiB } from '@/server/native/image-tool';
import { measureSample } from '@/server/commerce-analysis/sample';

const MiB = 1024 * 1024;
const memory = vi.hoisted(() => ({ used: 197, available: 530 }));
vi.mock('@/server/native/image-memory', () => ({ imageMemory: () => memory }));

// Only the header is being inspected here. The real decoder must still
// validate the data and the scan count before returning any fingerprint.
const jpeg = Buffer.from(
  'ffd8ffc00011080ed00ecf03012200021101031101ffda000c03010002110311003f003f00ffd9',
  'hex',
);
it('advises banded observation only for an 8-bit three-component interleaved baseline scan', () => {
  const info = inspectRaster(jpeg, RASTER_LIMITS);
  expect(info).toMatchObject({ width: 3791, height: 3792, jpegBands: true });
  for (const [at, value] of [
    [3, 0xc1],
    [3, 0xc2],
    [6, 12],
    [11, 4],
    [25, 1],
    [32, 1],
    [33, 42],
    [34, 1],
  ] as const) {
    const changed = Buffer.from(jpeg);
    changed[at] = value;
    expect(inspectRaster(changed, RASTER_LIMITS).jpegBands).not.toBe(true);
  }
  const size = 1177460,
    output = 16 + 4 * (831 * 832 + 80 * 80);
  const full = imageWorkMiB('sample', info, size, output);
  const bands = jpegBandMiB(size, output);
  expect(full).toBe(96);
  expect(canDecode(full, 196.7, 264, 530)).toBe(false);
  expect(canDecode(bands, 196.7, 264, 530)).toBe(true);
  expect(canDecode(bands, 196.7, 264, 260)).toBe(false);
  expect(canDecode(jpegBandMiB(8 * MiB, output), 196.7, 264, 530)).toBe(false);
});

const python = process.env.ZIMAGE_TEST_PYTHON;
const decoder = process.env.ZIMAGE_TEST_DJPEG;
function fixture(orientation: number, progressive = false, mode = 'RGB', w = 3791, h = 3792) {
  return execFileSync(
    python!,
    [
      '-IB',
      '-c',
      `
from PIL import Image
import sys
im=Image.new(sys.argv[3],(int(sys.argv[4]),int(sys.argv[5])),0)
im.paste(137,(0,163,1495,1802))
if sys.argv[3]=='RGB':
 im.paste((23,61,91),(im.width-137,im.height-53,im.width,im.height))
 im.paste((77,219,33),(im.width-1,0,im.width,im.height))
exif=Image.Exif()
exif[274]=int(sys.argv[1])
im.save(sys.stdout.buffer,'JPEG',quality=91,exif=exif,progressive=sys.argv[2]=='true')
`,
      String(orientation),
      String(progressive),
      mode,
      String(w),
      String(h),
    ],
    { maxBuffer: 4 * MiB },
  );
}
afterEach(() => vi.unstubAllEnvs());
describe.skipIf(!python)('native compact JPEG dispatch', () => {
  beforeEach(() => {
    vi.stubEnv('ZIMAGE_BACKEND', 'native');
    vi.stubEnv('ZIMAGE_NATIVE_PYTHON', python!);
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB', '264');
    vi.stubEnv('ZIMAGE_NATIVE_DJPEG', decoder ?? '');
    memory.available = 530;
    memory.used = 197;
  });
  it.each(['', 'relative/djpeg', '/missing/decoder', '/usr/bin/true'])(
    'keeps unavailable decoder %s retryable',
    async (path) => {
      vi.stubEnv('ZIMAGE_NATIVE_DJPEG', path);
      const bytes = fixture(1);
      await expect(measureSample('user', bytes)).rejects.toMatchObject({ status: 503, retryable: true });
    },
  );
  it.each([1, 3, 6, 8])(
    'discards a stream with a wrong header, short read, trailing data or failed exit (EXIF %i)',
    (orientation) => {
      const dir = mkdtempSync(join(tmpdir(), 'zimage-decoder-'));
      const tool = join(dir, 'decoder');
      const bytes = execFileSync(python!, [
        '-IB',
        '-c',
        "from PIL import Image; import sys; Image.new('RGB',(2,1)).save(sys.stdout.buffer,'JPEG')",
      ]);
      const meta = {
        action: 'sample',
        format: 'jpeg',
        width: 2,
        height: 1,
        orientation,
        size: bytes.length,
        seed: 'test',
        grids: orientation < 5 ? [[[0, 1], [0]]] : [[[0], [0, 1]]],
        streamJPEG: true,
      };
      const input = Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n'), bytes]);
      try {
        // A whitespace byte right after the required newline belongs to pixel zero.
        const header = 'P6\n2 1\n255\n';
        const valid = header + ' abcde';
        for (const [output, code, ok] of [
          [valid, 0, true],
          [valid.replace('2 1', '1 2'), 0, false],
          [valid.slice(0, -1), 0, false],
          [valid + 'x', 0, false],
          [valid, 1, false],
        ] as const) {
          writeFileSync(tool, `#!/bin/sh\nprintf '%s' '${output}'\nexit ${code}\n`, { mode: 0o700 });
          const result = spawnSync(python!, ['-IB', 'scripts/native-raster.py'], {
            env: { NODE_ENV: 'test', ZIMAGE_NATIVE_DJPEG: tool },
            timeout: 5000,
            input,
          });
          expect(result.status).toBe(ok ? 0 : 75);
          if (ok)
            expect([...result.stdout.subarray(16)]).toEqual(
              orientation === 3 || orientation === 8
                ? [99, 100, 101, 255, 32, 97, 98, 255]
                : [32, 97, 98, 255, 99, 100, 101, 255],
            );
          else expect(result.stdout).toHaveLength(0);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    15000,
  );
  it.skipIf(!decoder)('checks the configured decoder against Pillow before deployment', () => {
    const check = (cli: string) =>
      spawnSync(python!, ['-IB', 'scripts/native-raster.py', '--check'], {
        env: { NODE_ENV: 'test', ZIMAGE_NATIVE_DJPEG: cli },
        timeout: 5000,
      }).status;
    expect(check(decoder!)).toBe(0);
    expect(check('/usr/bin/true')).not.toBe(0);
  });
  it('refuses a rotated scan before launching a decoder when private scratch space is insufficient', () => {
    const bytes = fixture(6);
    const request = {
      action: 'sample',
      format: 'jpeg',
      width: 3791,
      height: 3792,
      orientation: 6,
      size: bytes.length,
      seed: 'space',
      grids: [],
      streamJPEG: true,
    };
    const check = spawnSync(
      python!,
      [
        '-IB',
        '-c',
        `
import os, runpy, subprocess, types
os.fstatvfs=lambda _: types.SimpleNamespace(f_bavail=1,f_frsize=4096)
subprocess.Popen=lambda *args,**kwargs: os._exit(99)
runpy.run_path("scripts/native-raster.py",run_name="__main__")
`,
      ],
      {
        input: Buffer.concat([Buffer.from(JSON.stringify(request) + '\n'), bytes]),
        env: { NODE_ENV: 'test', ZIMAGE_NATIVE_DJPEG: '/never-launched' },
        timeout: 5000,
      },
    );
    expect(check.status).toBe(75);
    expect(check.stdout).toHaveLength(0);
  });
  it.skipIf(!decoder).each([1, 2, 3, 4, 5, 6, 7, 8])(
    'matches the original fingerprint, color grid, edges and crops for EXIF %i',
    async (orientation) => {
      const bytes = fixture(orientation);
      const original = Buffer.from(bytes);
      const region = { x: 0.11, y: 0.22, w: 0.51, h: 0.52 };
      for (const area of [undefined, region]) {
        memory.used = 120;
        vi.stubEnv('ZIMAGE_NATIVE_DJPEG', '/missing/no-fallback-needed');
        const full = await measureSample('user', bytes, area);
        memory.used = orientation <= 2 ? 197 : 179.4;
        vi.stubEnv('ZIMAGE_NATIVE_DJPEG', decoder!);
        expect(await measureSample('user', bytes, area)).toEqual(full);
      }
      expect(bytes.equals(original)).toBe(true);
      memory.available = 248;
      await expect(measureSample('user', bytes)).rejects.toMatchObject({ status: 503 });
    },
    25000,
  );
  it.skipIf(!decoder)(
    'rejects over-limit, multi-scan and non-RGB images without changing admission for EXIF 1',
    async () => {
      memory.used = 179.4;
      for (const bytes of [
        fixture(3, false, 'RGB', 4000, 4001),
        fixture(7, true),
        fixture(5, false, 'L'),
        fixture(8, false, 'CMYK'),
      ])
        await expect(measureSample('user', bytes)).rejects.toMatchObject({ status: 503, retryable: true });
      await expect(measureSample('user', fixture(1, false, 'RGB', 4000, 4001))).resolves.toBeDefined();
    },
    25000,
  );
  it.skipIf(!decoder)(
    'retains admission limits when rotation needs more headroom, or the scan is ineligible',
    async () => {
      for (const bytes of [fixture(6), fixture(1, true), fixture(1, false, 'L'), fixture(1, false, 'CMYK')])
        await expect(measureSample('user', bytes)).rejects.toMatchObject({ status: 503 });
    },
    15000,
  );
});
