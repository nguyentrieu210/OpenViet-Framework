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

// Midpoints of closest approach on forward rays, computed relative to the
// first centre. Never inspect surveyed coordinates to select a solution.
export function intersectMedian(rays: { o: number[]; d: number[] }[], fallback: number[]) {
  if (rays.length < 4) return fallback;
  const stride = Math.max(1, Math.ceil(rays.length / 64)),
    sample = rays.filter((_, i) => i % stride === 0);
  const coords: number[][] = [[], [], []],
    contributors = new Set<number>();
  for (let i = 0; i < sample.length; i++)
    for (let j = 0; j < i; j++) {
      const a = sample[i],
        b = sample[j],
        dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const cos = dot(a.d, b.d),
        den = 1 - cos * cos;
      if (den < Math.sin(Math.PI / 30) ** 2) continue;
      const delta = a.o.map((v, k) => b.o[k] - v),
        u = dot(a.d, delta),
        v = dot(b.d, delta);
      const t = (u - cos * v) / den,
        s = (cos * u - v) / den;
      if (!(t > 0 && s > 0)) continue;
      contributors.add(i);
      contributors.add(j);
      coords.forEach((list, k) => list.push((a.o[k] + b.o[k] + t * a.d[k] + s * b.d[k]) / 2));
    }
  if (coords[0].length < 4 || contributors.size < Math.max(4, sample.length * 0.6)) return fallback;
  const xyz = coords.map((list) => {
    list.sort((a, b) => a - b);
    return (list[(list.length - 1) >> 1] + list[list.length >> 1]) / 2;
  });
  const misfit = (x: number[]) =>
    sample
      .map(({ d, o }) => {
        const v = x.map((z, k) => z - o[k]),
          depth = v.reduce((s, e, k) => s + e * d[k], 0);
        return depth <= 0 ? Infinity : Math.hypot(...v.map((z, k) => z - depth * d[k])) / depth;
      })
      .sort((a, b) => a - b)[sample.length >> 1];
  const error = misfit(xyz);
  return Number.isFinite(error) && error <= 1.3 * misfit(fallback) + 1e-10 ? xyz : fallback;
}

// A second, conflicting height stays provisional until another observation
// confirms one hypothesis. Do not invent an intermediate roof/ground level.
export function fuseHeight(
  z: Float32Array,
  counts: Uint16Array,
  other: Float32Array,
  i: number,
  height: number,
  limit: number,
) {
  const n = counts[i];
  if (!n) {
    z[i] = height;
    counts[i] = 1;
    return;
  }
  const delta = height - z[i];
  if (Math.abs(delta) <= limit) {
    z[i] += delta / (n + 1);
    counts[i] = Math.min(65535, n + 1);
    other[i] = NaN;
  } else if (n === 1) {
    if (Math.abs(other[i] - height) <= limit) {
      z[i] = (other[i] + height) / 2;
      counts[i] = 2;
      other[i] = NaN;
    } else other[i] = height;
  }
}

// Resolve only with original observations. A resolved cell must never vote
// in a later neighbourhood and neither hypothesis may bridge a height edge.
export function resolveConflicts(z: Float32Array, alt: Float32Array, width: number, limit: number) {
  let kept = 0,
    missing = 0;
  for (let i = 0; i < z.length; i++) {
    if (!Number.isFinite(alt[i])) continue;
    const a = z[i],
      b = alt[i],
      x = i % width;
    let va = 0,
      vb = 0,
      n = 0;
    for (let yy = Math.max(0, i - x - 2 * width); yy <= Math.min(z.length - width, i - x + 2 * width); yy += width)
      for (let j = yy + Math.max(0, x - 2); j <= yy + Math.min(width - 1, x + 2); j++) {
        if (Number.isFinite(alt[j]) || z[j] === -9999) continue;
        n++;
        if (Math.abs(z[j] - a) <= limit) va++;
        if (Math.abs(z[j] - b) <= limit) vb++;
      }
    if (Math.max(va, vb) >= Math.max(4, n * 0.6) && Math.min(va, vb) <= n * 0.2) {
      z[i] = va > vb ? a : b;
      kept++;
    } else {
      z[i] = -9999;
      missing++;
    }
  }
  return { kept, missing };
}
