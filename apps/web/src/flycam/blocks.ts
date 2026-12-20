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

// Restore only measured, bracketed cells rejected by the 3x3 filter.
// Read exclusively from the raw grid until every decision has been made.
// The output is independent of the immutable projection grid.
export function recoverMeasured(
  raw: Float32Array,
  projection: Float32Array,
  out: Float32Array,
  w: number,
  h: number,
  gsd: number,
) {
  if (
    raw.length !== w * h ||
    out.length !== raw.length ||
    projection.length !== raw.length ||
    raw.buffer === out.buffer ||
    projection.buffer === out.buffer ||
    projection.buffer === raw.buffer
  )
    throw Error('Lưới độ cao không độc lập.');
  out.set(projection);
  let count = 0;
  const radius = Math.min(5, Math.floor(0.18 / gsd)),
    tolerance = Math.min(0.25, Math.max(0.1, 6 * gsd));
  if (radius < 2) return count;
  for (let y = radius; y < h - radius; y++)
    for (let x = radius; x < w - radius; x++) {
      const i = y * w + x,
        v = raw[i];
      if (projection[i] !== -9999 || v === -9999 || !Number.isFinite(v)) continue;
      let good = 0,
        total = 0,
        sides = 0;
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          if (!(dx || dy) || dx * dx + dy * dy > radius * radius) continue;
          const a = raw[i + dy * w + dx];
          if (a === -9999 || !Number.isFinite(a)) continue;
          total++;
          if (Math.abs(a - v) > tolerance) continue;
          good++;
          sides |= Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy < 0 ? 4 : 8;
        }
      if (good >= 5 && good * 3 >= total * 2 && sides === 15) {
        out[i] = v;
        count++;
      }
    }
  return count;
}
