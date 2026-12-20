import type { Features, Reconstruction } from 'colmap-wasm';
import { warp, type Lens } from './stereo';

// Damped diagonal blocks of the robust reprojection normal equations.
// Accumulate directly, never materialise the full observations x unknowns matrix.
function normal(n: number) {
  const a = Array.from({ length: n }, () => new Float64Array(n + 1));
  return {
    add(j: number[], e: number, w: number) {
      for (let i = 0; i < n; i++) {
        const t = j[i] * w;
        for (let k = 0; k < n; k++) a[i][k] += t * j[k];
        a[i][n] += t * e;
      }
    },
    step() {
      for (let i = 0; i < n; i++) a[i][i] = 1.08 * a[i][i] + 1e-6;
      for (let i = 0; i < n; i++) {
        const d = a[i][i];
        for (let k = i; k <= n; k++) a[i][k] /= d;
        for (let r = 0; r < n; r++)
          if (r !== i) {
            const f = a[r][i];
            for (let k = i; k <= n; k++) a[r][k] -= f * a[i][k];
          }
      }
      return a.map((r) => r[n] * 0.4);
    },
  };
}
type Pose = Reconstruction['images'][number];
function rotate(im: Pose, [x, y, z, tx, ty, tz]: number[]) {
  const R = im.R!,
    t = im.t!,
    angle = Math.hypot(x, y, z);
  if (angle > 0.02) return;
  const a = angle ? Math.sin(angle) / angle : 1,
    b = angle ? (1 - Math.cos(angle)) / (angle * angle) : 0.5;
  for (let i = 0; i < 4; i++) {
    const u = i === 3 ? t[0] : R[i],
      v = i === 3 ? t[1] : R[i + 3],
      w = i === 3 ? t[2] : R[i + 6];
    const p = y * w - z * v,
      q = z * u - x * w,
      r = x * v - y * u;
    const l = u + a * p + b * (y * r - z * q),
      m = v + a * q + b * (z * p - x * r),
      n = w + a * r + b * (x * q - y * p);
    if (i === 3) im.t = [l + tx, m + ty, n + tz];
    else {
      R[i] = l;
      R[i + 3] = m;
      R[i + 6] = n;
    }
  }
}
// Keep two extrinsics fixed to anchor orientation, scale and translation.
// Entire tracks are excluded from parameter updates and scored separately.
export async function adjust(rec: Reconstruction, features: Features[], signal: AbortSignal) {
  const anchors = new Set(rec.images.flatMap((v, i) => (v.registered ? [i] : [])).slice(0, 2));
  if (anchors.size < 2 || rec.points.length < 100) return;
  const trial = structuredClone(rec),
    { camera: c, images, points } = trial,
    side = Math.max(c.width, c.height);
  const lens: Lens = { k1: 0, k2: 0, p1: 0, p2: 0, skew: 0 };
  let before = 0,
    train = 0,
    last = Infinity,
    after = 0;
  for (let iter = 0; iter <= 6; iter++) {
    const params = normal(7),
      poses = images.map(() => normal(6));
    let test = 0,
      fit = 0,
      held = 0,
      count = 0;
    for (let j = 0; j < points.length; j++) {
      if (!(j % 4096)) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      const q = points[j],
        point = normal(3),
        check = j % 10 === 0;
      let total = 0;
      for (const [i, k] of q.track) {
        const { R, t } = images[i];
        if (!R || !t) return;
        const [u, v, w] = q.xyz,
          X = R[0] * u + R[1] * v + R[2] * w + t[0],
          Y = R[3] * u + R[4] * v + R[5] * w + t[1],
          Z = R[6] * u + R[7] * v + R[8] * w + t[2];
        if (!(Z > 0)) return;
        const a = X / Z,
          b = Y / Z,
          x = (c.cx + a * c.focal - c.width / 2) / side,
          y = (c.cy + b * c.focal - c.height / 2) / side;
        const [dx, dy] = warp(x, y, lens);
        const obs = features[i].keypoints,
          ex = obs[6 * k] - (dx * side + c.width / 2),
          ey = obs[6 * k + 1] - (dy * side + c.height / 2);
        const err = Math.hypot(ex, ey),
          weight = Math.min(1, 1.5 / Math.max(err, 1e-9));
        total += err;
        if (check) {
          test += err * err;
          held++;
          continue;
        }
        fit += err * err;
        count++;
        if (iter === 6) continue;
        const r = x * x + y * y,
          f = c.focal,
          s = f / Z;
        // First order pinhole pose blocks, Brown distortion evaluated at every new iterate.
        params.add([a, 1, 0, side * x * r, side * x * r * r, 2 * side * x * y, side * (r + 2 * x * x)], ex, weight);
        params.add([b, 0, 1, side * y * r, side * y * r * r, side * (r + 2 * y * y), 2 * side * x * y], ey, weight);
        poses[i].add([-f * a * b, f * (1 + a * a), -f * b, s, 0, -s * a], ex, weight);
        poses[i].add([-f * (1 + b * b), f * a * b, f * a, 0, s, -s * b], ey, weight);
        point.add(
          [0, 1, 2].map((k) => s * (R[k] - a * R[k + 6])),
          ex,
          weight,
        );
        point.add(
          [0, 1, 2].map((k) => s * (R[k + 3] - b * R[k + 6])),
          ey,
          weight,
        );
      }
      q.error = total / q.track.length;
      if (!check && iter < 6) {
        const step = point.step();
        for (let k = 0; k < 3; k++) q.xyz[k] += step[k];
      }
    }
    if (!held || !count || !Number.isFinite(fit + test) || fit > last) return;
    after = Math.sqrt(test / held);
    if (!iter) {
      before = after;
      train = fit;
    }
    last = fit;
    if (iter === 6) break;
    images.forEach((im, i) => {
      if (im.registered && !anchors.has(i)) rotate(im, poses[i].step());
    });
    const [df, du, dv, k1, k2, p1, p2] = params.step();
    c.focal += df;
    c.cx += du;
    c.cy += dv;
    lens.k1 += k1;
    lens.k2 += k2;
    lens.p1 += p1;
    lens.p2 += p2;
    if (
      Math.abs(c.focal / rec.camera.focal - 1) > 0.03 ||
      Math.hypot(c.cx - rec.camera.cx, c.cy - rec.camera.cy) > side * 0.015 ||
      Math.abs(lens.k1) > 0.15 ||
      Math.abs(lens.k2) > 0.2 ||
      Math.hypot(lens.p1, lens.p2) > 0.01
    )
      return;
  }
  if (!(after < before * 0.999 && last < train)) return;
  // Export and GCP fitting expect keypoints in the corrected pinhole image.
  for (const { keypoints: p } of features)
    for (let k = 0; k < p.length; k += 6) {
      const u = (p[k] - c.width / 2) / side,
        v = (p[k + 1] - c.height / 2) / side;
      let x = u,
        y = v;
      for (let t = 0; t < 6; t++) {
        const [a, b] = warp(x, y, lens);
        x += u - a;
        y += v - b;
      }
      p[k] = x * side + c.width / 2;
      p[k + 1] = y * side + c.height / 2;
    }
  return { trial, lens, before, after };
}
