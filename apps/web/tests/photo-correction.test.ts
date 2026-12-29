import { describe, expect, it } from 'vitest';
import { correctionBox, tone, resetCorrection } from '@/features/commerce/workbench/photo-correction';

describe('reversible local polish', () => {
  it('keeps the source grid at reset and adds the requested transparent short-edge margin', () => {
    expect(correctionBox(101, 49, resetCorrection)).toEqual({ width: 101, height: 49, radians: 0 });
    expect(correctionBox(200, 100, { ...resetCorrection, padding: 5 })).toEqual({
      width: 210,
      height: 110,
      radians: 0,
    });
  });
  it('fits every corner for clockwise and counterclockwise tilt in either orientation', () => {
    for (const [w, h] of [
      [480, 1103],
      [2048, 30],
      [809, 809],
    ] as const)
      for (const angle of [-8, -0.5, 0, 2, 8]) {
        const box = correctionBox(w, h, { ...resetCorrection, angle });
        const a = box.radians;
        expect(a).toBeCloseTo((angle * Math.PI) / 180);
        for (const x of [-w / 2, w / 2])
          for (const y of [-h / 2, h / 2]) {
            expect(Math.abs(x * Math.cos(a) - y * Math.sin(a))).toBeLessThanOrEqual(box.width / 2);
            expect(Math.abs(y * Math.cos(a) + x * Math.sin(a))).toBeLessThanOrEqual(box.height / 2);
          }
      }
  });
  it('refuses unsafe fields, extreme panoramas and oversized exports before allocating canvas memory', () => {
    for (const change of [
      { padding: 13 },
      { padding: -1 },
      { angle: 9 },
      { exposure: Number.NaN },
      { exposure: 1 },
    ])
      expect(() => correctionBox(512, 512, { ...resetCorrection, ...change })).toThrow();
    for (const [w, h] of [
      [0, 100],
      [100, 1.5],
      [6000, 5000],
      [8193, 90],
      [8192, 2300],
    ] as const)
      expect(() => correctionBox(w, h, { ...resetCorrection, angle: 8 })).toThrow();
  });
  it('protects black, reflected white, transparent pixels and alpha while lifting midtones', () => {
    const src = Uint8ClampedArray.from([
      0, 0, 0, 255, 255, 255, 255, 255, 235, 141, 19, 0, 127, 127, 127, 125,
    ]);
    const data = src.slice();
    tone(data, 0);
    expect(data).toEqual(src);
    tone(data, 0.5);
    expect(data.slice(0, 12)).toEqual(src.slice(0, 12));
    expect(data[12]).toBeGreaterThan(127);
    expect(data[13]).toEqual(data[12]);
    expect(data[15]).toEqual(125);
    const dim = src.slice();
    tone(dim, -0.5);
    expect(dim[12]).toBeLessThan(127);
    expect(dim.slice(0, 12)).toEqual(src.slice(0, 12));
    expect(src[12]).toBe(127);
  });
});
