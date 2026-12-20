// Linear interpolation is allowed only across a short, bracketed gap.
// Never use an interpolated cell to validate a second gap, or cross a cliff.
export function spanGaps(z: Float32Array, w: number, h: number, gsd: number) {
  const src = z.slice(),
    limit = Math.min(192, Math.floor(2 / gsd));
  let filled = 0;
  for (const horizontal of [true, false]) {
    const rows = horizontal ? h : w,
      n = horizontal ? w : h,
      step = horizontal ? 1 : w;
    for (let r = 0; r < rows; r++) {
      let left = -1;
      const start = horizontal ? r * w : r;
      for (let j = 0; j < n; j++) {
        const b = start + j * step;
        if (src[b] === -9999) continue;
        const length = j - left;
        if (left >= 0 && length > 1 && length - 1 <= limit) {
          const a = start + left * step,
            delta = src[b] - src[a];
          if (Math.abs(delta) < 0.25 + 0.25 * gsd * length) {
            for (let k = 1; k < length; k++) {
              const p = a + step * k,
                v = src[a] + (delta * k) / length;
              if (z[p] === -9999) {
                z[p] = v;
                filled++;
              } else if (Math.abs(z[p] - v) < 0.35) z[p] = (z[p] + v) / 2;
              else {
                z[p] = -9999;
                filled--;
              }
            }
          }
        }
        left = j;
      }
    }
  }
  return filled;
}

export function laneLimit(max: number, used: number, capacity: number) {
  const ratio = capacity > 0 ? used / capacity : 0;
  return ratio > 0.86 ? 1 : ratio > 0.72 ? Math.max(1, Math.ceil(max / 2)) : max;
}
