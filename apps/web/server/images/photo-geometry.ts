// Spatial distribution of contrast, in actual photo coordinates. A strong
// axis can guide a shot but never asserts that it is the product outline.
export function photoGeometry(
  luma: Float32Array,
  w: number,
  h: number,
): { axis: 'vertical' | 'horizontal' | 'diagonal' | 'balanced'; busy: boolean } {
  let n = 0,
    x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0,
    edges = 0,
    rim = 0;
  for (let j = 1; j < 79; j++)
    for (let i = 1; i < 79; i++) {
      const k = j * 80 + i;
      const gradient = Math.abs(luma[k + 1]! - luma[k - 1]!) + Math.abs(luma[k + 80]! - luma[k - 80]!);
      if (gradient < 32) continue;
      edges++;
      if (i < 9 || j < 9 || i >= 71 || j >= 71) rim++;
      const weight = Math.min(gradient, 170);
      const u = (i * w) / 80,
        v = (j * h) / 80;
      n += weight;
      x += u * weight;
      y += v * weight;
      xx += u * u * weight;
      yy += v * v * weight;
      xy += u * v * weight;
    }
  const busy = edges > 2400 || (edges > 1650 && rim > 760);
  if (edges < 40) return { axis: 'balanced', busy };
  const vx = xx / n - (x / n) ** 2,
    vy = yy / n - (y / n) ** 2,
    cov = xy / n - (x * y) / (n * n);
  const anisotropy = Math.hypot(vx - vy, 2 * cov) / Math.max(0.0001, vx + vy);
  const angle = (Math.abs(Math.atan2(2 * cov, vx - vy)) * 90) / Math.PI;
  const axis =
    anisotropy < 0.32 ? 'balanced' : angle < 19 ? 'horizontal' : angle > 71 ? 'vertical' : 'diagonal';
  // A dark, thin silhouette can get lost in a textured tabletop. Test a
  // separate concentration of shadows and require a clear principal axis.
  if (axis === 'balanced' && !busy) {
    const median = luma.slice().sort()[3200]!;
    n = x = y = xx = yy = xy = 0;
    let dark = 0;
    for (let j = 9; j < 71; j++)
      for (let i = 9; i < 71; i++) {
        const q = median - luma[j * 80 + i]! - 25;
        if (q <= 0) continue;
        dark++;
        const u = (i * w) / 80,
          v = (j * h) / 80;
        n += q;
        x += u * q;
        y += v * q;
        xx += u * u * q;
        yy += v * v * q;
        xy += u * v * q;
      }
    if (dark >= 80 && dark < 1500) {
      const dx = xx / n - (x / n) ** 2,
        dy = yy / n - (y / n) ** 2,
        cross = xy / n - (x * y) / (n * n);
      if (Math.hypot(dx - dy, 2 * cross) > 0.72 * (dx + dy)) {
        const slant = (Math.abs(Math.atan2(2 * cross, dx - dy)) * 90) / Math.PI;
        return { axis: slant < 19 ? 'horizontal' : slant > 71 ? 'vertical' : 'diagonal', busy };
      }
    }
  }
  return { axis, busy };
}

// A tall, rounded upper boundary on a plain field is evidence for checking
// projection. It cannot identify an object or prove a particular camera angle.
// Use the same upright 80 square observation as photoGeometry, never a crop.
export function hasUpperArc(
  luma: Float32Array,
  w: number,
  h: number,
  geometry = photoGeometry(luma, w, h),
): boolean {
  if (geometry.busy || geometry.axis !== 'vertical' || Math.min(w, h) < 160) return false;
  const background = luma.slice(0, 80).sort()[40]!;
  if (background < 140) return false;
  const rows: { span: number; center: number; filled: number }[] = [];
  for (let y = 0; y < 80; y++) {
    let left = 80,
      right = -1,
      filled = 0;
    for (let x = 0; x < 80; x++) {
      const delta = background - luma[80 * y + x]!;
      // Reject clipped silhouettes, strong shadows on a border and patterns.
      if ((!y || y === 79 || x < 2 || x >= 78) && Math.abs(delta) > 32) return false;
      if (delta < 42) continue;
      left = Math.min(left, x);
      right = x;
      filled++;
    }
    rows.push({ span: Math.max(0, right - left + 1), center: (left + right) / 2, filled });
  }
  const top = rows.findIndex((row) => row.filled >= 3);
  let bottom = rows.length - 1;
  while (bottom >= 0 && rows[bottom]!.filled < 3) bottom--;
  if (top < 1 || top > 30 || bottom - top < 32) return false;
  const body = rows.slice(top, bottom + 1);
  const width = Math.max(...body.map((row) => row.span));
  if (width < 18 || body.length * h < 1.35 * width * w) return false;
  // A thin neck followed by wider shoulders, a wedge or a one-sided
  // slope are all poor evidence. Require an early, symmetric rise that
  // flattens out, and broad support below it.
  const peak = body.findIndex((row) => row.span >= width * 0.92);
  const rise = (peak * h) / (width * w);
  if (peak < 3 || peak > body.length * 0.29 || rise < 0.1 || rise > 0.36) return false;
  if (body[0]!.span > width * 0.62 || body[Math.ceil(peak / 2)]!.span < width * 0.65) return false;
  const center = body[peak]!.center;
  for (const [i, row] of body.entries()) {
    if (row.filled < row.span * 0.78 || Math.abs(row.center - center) > width * 0.13) return false;
    if (i > 0 && i <= peak && row.span + 2 < body[i - 1]!.span) return false;
    if (i > peak && i < body.length * 0.85 && row.span < width * 0.56) return false;
  }
  return true;
}
