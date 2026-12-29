import { describe, expect, it } from 'vitest';
import { alignedMarks } from '../server/images/aligned-marks';

function image(points: [number, number][], transparent = false) {
  const width = 600;
  const data = new Uint8ClampedArray(width * width * 4);
  for (let i = 0; i < width * width; i++) {
    data.fill(85, 4 * i, 4 * i + 3);
    data[4 * i + 3] = 255;
  }
  for (const [x, y] of points) {
    for (let j = -4; j <= 4; j++)
      for (let k = -4; k <= 4; k++) {
        if (j * j + k * k > 16) continue;
        const p = 4 * ((j + y) * width + k + x);
        data.fill(15, p, p + 3);
        if (transparent) data[p + 3] = 0;
      }
  }
  return { width, height: width, data };
}
function row(n: number, dx = 18, dy = 0, y = 95) {
  return Array.from({ length: n }, (_, i): [number, number] => [120 + i * dx, y + i * dy]);
}
describe('isolated repeated marks on a photograph', () => {
  it('counts an isolated regular line with no orientation or fixed-count assumption', () => {
    for (const [n, dx, dy] of [
      [5, 0, 21],
      [6, -14, 11],
      [7, 17, 14],
      [12, 18, 0],
    ] as const)
      expect(alignedMarks(image(row(n, dx, dy)))).toBe(n);
  });
  it('ignores a single distant spot and avoids counting evenly spaced parts of a broken row', () => {
    expect(alignedMarks(image([...row(7, 0, 20), [120, 480]]))).toBe(7);
    expect(alignedMarks(image(row(9).filter((_, i) => i !== 6)))).toBeUndefined();
    expect(alignedMarks(image(row(7).map(([x, y], i) => [x + (i === 3 ? 5 : 0), y])))).toBeUndefined();
  });
  it('abstains on a pattern, incomplete sequence, ambiguity, alpha or tiny image', () => {
    for (const points of [
      [],
      row(4),
      row(17),
      row(8).filter((_, i) => i !== 4),
      [...row(6), ...row(6, 18, 0, 200)],
    ])
      expect(alignedMarks(image(points))).toBeUndefined();
    expect(alignedMarks(image(row(6), true))).toBeUndefined();
    expect(alignedMarks({ width: 24, height: 12, data: new Uint8ClampedArray(24 * 12 * 4) })).toBeUndefined();
  });
});
