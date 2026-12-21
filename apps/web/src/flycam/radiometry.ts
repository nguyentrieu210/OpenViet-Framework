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

// Compare only projections of the same ground cell. Each occupied cell has
// one vote per view. Median residuals reject shadows, moving leaves and parallax.
// Reuse the atlas accumulation buffer instead of constructing an image-pair matrix.
export function overlapOffsets(
  layers: { x: number; y: number; w: number; s: Float32Array; uv: Uint32Array }[],
  columns: number,
  qa: Uint8Array,
  sums: Float32Array,
) {
  // Borrow the residual byte until the corrected atlas is ready.
  for (let i = 1; i < qa.length; i += 3) qa[i] = 0;
  const offsets = layers.map(() => [0, 0, 0]);
  const bins = new Uint32Array(3 * 129);
  for (let pass = 0; pass < 5; pass++) {
    sums.fill(0);
    for (const [a, l] of layers.entries()) {
      for (let j = 0; j < l.s.length; j++) {
        if (!l.s[j] || !l.uv[j]) continue;
        const i = 3 * ((l.y + Math.floor(j / l.w)) * columns + l.x + (j % l.w));
        if (qa[i] < 2 || qa[i] === 255) continue;
        const p = l.uv[j], r = p & 255, g = (p >>> 8) & 255, b = (p >>> 16) & 255;
        if (Math.min(r, g, b) < 8 || Math.max(r, g, b) > 247) continue;
        if (!pass) qa[i + 1]++;
        for (let k = 0; k < 3; k++) sums[i + k] += ((l.uv[j] >>> (8 * k)) & 255) + offsets[a][k];
      }
    }
    let change = 0;
    for (const [a, l] of layers.entries()) {
      bins.fill(0);
      let count = 0;
      for (let j = 0; j < l.s.length; j++) {
        if (!l.s[j] || !l.uv[j]) continue;
        const i = 3 * ((l.y + Math.floor(j / l.w)) * columns + l.x + (j % l.w));
        if (qa[i] < 2 || qa[i] === 255) continue;
        const pixel = l.uv[j];
        const low = Math.min(pixel & 255, (pixel >>> 8) & 255, (pixel >>> 16) & 255);
        const high = Math.max(pixel & 255, (pixel >>> 8) & 255, (pixel >>> 16) & 255);
        if (qa[i + 1] < 2 || low < 8 || high > 247) continue;
        for (let k = 0; k < 3; k++) {
          const delta = sums[i + k] / qa[i + 1] - ((pixel >>> (8 * k)) & 255) - offsets[a][k];
          bins[k * 129 + 64 + Math.max(-64, Math.min(64, Math.round(delta * 2)))]++;
        }
        count++;
      }
      if (count < 64) continue;
      for (let k = 0; k < 3; k++) {
        let n = 0,
          m = 0;
        for (; m < 129; m++) {
          n += bins[k * 129 + m];
          if (2 * n >= count) break;
        }
        let support = 0;
        for (let b = Math.max(0, m - 20); b <= Math.min(128, m + 20); b++) support += bins[k * 129 + b];
        if (support < 0.55 * count) continue;
        const prior = offsets[a][k];
        const next = Math.max(-24, Math.min(24, prior + 0.45 * (m - 64)));
        offsets[a][k] = next;
        change = Math.max(change, Math.abs(next - prior));
      }
    }
    if (change < 0.4) break;
  }
  for (let i = 1; i < qa.length; i += 3) qa[i] = 0;
  return offsets;
}

// Centre is already corrected. Correct the surround before splitting frequencies.
export function lowBand(center: number, surround: number, offset: number) {
  return (center + (offset ? exposure(surround, offset) : surround)) * 0.5;
}
