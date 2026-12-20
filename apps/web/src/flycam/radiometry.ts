// Contrast compensation at the actual subpixel position. The four samples
// defining the interpolation bound each channel, including saturated edges.
export function restoreDetail(
  p: Uint8ClampedArray,
  w: number,
  h: number,
  u: number,
  v: number,
  out: Uint8ClampedArray,
  at = 0,
) {
  const x = u - 0.5,
    y = v - 0.5,
    i = Math.floor(x),
    j = Math.floor(y);
  if (i < 1 || i + 2 >= w || j < 1 || j + 2 >= h) return;
  const fx = x - i,
    fy = y - j,
    a = (i + j * w) * 4,
    d = w * 4;
  for (let c = 0; c < 3; c++) {
    const k = a + c,
      A = p[k],
      B = p[k + 4],
      C = p[k + d],
      D = p[k + d + 4];
    const value = out[at + c],
      min = Math.min(A, B, C, D),
      max = Math.max(A, B, C, D);
    if (max - min < 4 || value <= min || value >= max) continue;
    const xx = ((A + B - p[k - 4] - p[k + 8]) * (1 - fy) + (C + D - p[k + d - 4] - p[k + d + 8]) * fy) * fx * (1 - fx);
    const yy =
      ((A + C - p[k - d] - p[k + 2 * d]) * (1 - fx) + (B + D - p[k - d + 4] - p[k + 2 * d + 4]) * fx) * fy * (1 - fy);
    out[at + c] = Math.max(min, Math.min(max, value + Math.max(-10, Math.min(10, 0.5 * (xx + yy)))));
  }
}

export function mixConfidence(count: number, difference: number, contrast: number) {
  return count < 2 ? 0 : Math.min(1, Math.max(0, (difference - 34) / 46, Math.min(0.2, (contrast - 75) / 200)));
}
export function exposure(value: number, offset: number) {
  return value + offset * Math.min(1, value / 24, (255 - value) / 24);
}
