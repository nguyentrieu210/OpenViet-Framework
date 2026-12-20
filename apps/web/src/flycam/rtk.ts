import { blocks } from './photos';
import type { Camera, Features, Reconstruction } from 'colmap-wasm';
import type { Lens } from './stereo';
export type Station = { center: number[]; rotation: number[]; target: number[]; sigma: number };
type State = { poses: Station[]; camera: Camera; lens: Lens; xyz: Float64Array };
const globals = 7;
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// SPD solve in place. Also used on each 3 x 3 tie point block.
function factor(A: Float64Array, n: number) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let v = A[n * i + j];
      for (let k = 0; k < j; k++) v -= A[n * i + k] * A[n * j + k];
      if (i === j) {
        if (!(v > 0)) return false;
        A[n * i + j] = Math.sqrt(v);
      } else A[n * i + j] = v / A[n * j + j];
    }
  }
  return true;
}
function solve(A: Float64Array, b: Float64Array) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) b[i] -= A[i * n + k] * b[k];
    b[i] /= A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) b[i] -= A[k * n + i] * b[k];
    b[i] /= A[i * n + i];
  }
}
function rotated(r: number[], x: number, y: number, z: number) {
  const theta = Math.hypot(x, y, z);
  if (theta < 1e-12) return r;
  const a = Math.sin(theta) / theta,
    b = (1 - Math.cos(theta)) / (theta * theta),
    out = r.slice();
  for (let i = 0; i < 3; i++) {
    const u = r[i],
      v = r[i + 3],
      w = r[i + 6],
      p = y * w - z * v,
      q = z * u - x * w,
      t = x * v - y * u;
    out[i] = u + a * p + b * (y * t - z * q);
    out[i + 3] = v + a * q + b * (z * p - x * t);
    out[i + 6] = w + a * t + b * (x * q - y * p);
  }
  return out;
}
function project(s: State, j: number, i: number) {
  const { camera: c, lens: l } = s,
    { rotation: r, center: t } = s.poses[i];
  const X = s.xyz[j * 3] - t[0],
    Y = s.xyz[j * 3 + 1] - t[1],
    Z = s.xyz[j * 3 + 2] - t[2];
  const d = r[6] * X + r[7] * Y + r[8] * Z;
  const a = (r[0] * X + r[1] * Y + r[2] * Z) / d,
    b = (r[3] * X + r[4] * Y + r[5] * Z) / d;
  const side = Math.max(c.width, c.height),
    x = (c.focal * a + c.cx - c.width / 2) / side,
    y = (c.focal * b + c.cy - c.height / 2) / side;
  const h = x * x + y * y,
    k = 1 + l.k1 * h + l.k2 * h * h;
  const u = c.width / 2 + side * (x * k + 2 * l.p1 * x * y + l.p2 * (h + 2 * x * x));
  const v = c.height / 2 + side * (y * k + 2 * l.p2 * x * y + l.p1 * (h + 2 * y * y));
  return { d, a, b, x, y, h, k, side, u, v };
}
// Treat fixed solutions as a station-level prior across correlated track observations.
// Cap leverage beyond eight reported standard deviations.
function prior(p: Station) {
  // A single bad fix must not pull an entire strip off the block.
  const sigma = Math.max(0.008, p.sigma),
    delta = p.target.map((x, k) => x - p.center[k]);
  const r = Math.sqrt(dot(delta, delta)) / sigma;
  return {
    cost: 64 * (r <= 8 ? r * r : 16 * r - 64),
    weight: (64 * Math.min(1, 8 / Math.max(1e-10, r))) / (sigma * sigma),
    delta,
  };
}
function evaluate(s: State, points: Reconstruction['points'], features: Features[], errors?: Float64Array) {
  let loss = 0,
    sum = 0,
    count = 0;
  for (const p of s.poses) loss += prior(p).cost;
  for (let j = 0; j < points.length; j++) {
    let error = 0;
    for (const [i, k] of points[j].track) {
      const { d, u, v } = project(s, j, i),
        f = features[i].keypoints;
      const e = Math.hypot(f[6 * k] - u, f[6 * k + 1] - v);
      if (!(d > 0 && Number.isFinite(e))) return { loss: Infinity, rms: Infinity };
      error += e;
      sum += e * e;
      count++;
      loss += e <= 1.5 ? e * e : 3 * e - 2.25;
    }
    if (errors) errors[j] = error / points[j].track.length;
  }
  return { loss, rms: Math.sqrt(sum / count) };
}

// Eliminate each XYZ block. Only camera variables enter the reduced system.
// A second pass reconstructs the XYZ increments without keeping a flight-sized Jacobian.
async function step(
  s: State,
  points: Reconstruction['points'],
  features: Features[],
  lambda: number,
  anchor: number | undefined,
  signal: AbortSignal,
) {
  const n = s.poses.length * 6 + globals,
    A = new Float64Array(n * n),
    rhs = new Float64Array(n);
  const { camera: c, lens: l } = s;
  const B = new Float64Array(9),
    q = new Float64Array(3),
    cross = new Float64Array(3 * n),
    tmp = new Float64Array(3);
  const indices = new Int32Array(n),
    seen = new Uint8Array(n);
  const next = s.xyz.slice();
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < points.length; j++) {
      if (j % 4096 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      B.fill(0);
      q.fill(0);
      let size = 0;
      for (const [i, key] of points[j].track) {
        const p = s.poses[i],
          r = p.rotation,
          f = features[i].keypoints;
        const { d, a, b, x, y, h, k, side, u, v } = project(s, j, i);
        const ex = f[6 * key] - u,
          ey = f[6 * key + 1] - v;
        const weight = Math.min(1, 1.5 / Math.max(1e-10, Math.hypot(ex, ey)));
        const radial = 2 * l.k1 + 4 * l.k2 * h,
          xy = x * y * radial + 2 * l.p1 * x + 2 * l.p2 * y;
        const offset = globals + 6 * i;
        for (let axis = 0; axis < 2; axis++) {
          const gx = axis ? xy : k + x * x * radial + 2 * l.p1 * y + 6 * l.p2 * x;
          const gy = axis ? k + y * y * radial + 2 * l.p2 * x + 6 * l.p1 * y : xy;
          const e = axis ? ey : ex,
            t = gx * a + gy * b,
            m = axis ? y : x;
          const P = [0, 1, 2].map((z) => (c.focal * (gx * r[z] + gy * r[3 + z] - t * r[6 + z])) / d);
          const C = [
            t,
            gx,
            gy,
            side * m * h,
            side * m * h * h,
            side * (axis ? h + 2 * y * y : 2 * x * y),
            side * (axis ? 2 * x * y : h + 2 * x * x),
            -P[0],
            -P[1],
            -P[2],
            -c.focal * (gy + t * b),
            c.focal * (gx + t * a),
            c.focal * (gy * a - gx * b),
          ];
          for (let h = 0; h < 3; h++) {
            q[h] += P[h] * weight * e;
            for (let z = 0; z < 3; z++) B[3 * h + z] += P[h] * P[z] * weight;
          }
          for (let h = 0; h < C.length; h++) {
            const row = h < globals ? h : offset + h - globals,
              w = C[h] * weight;
            if (!seen[row]) {
              indices[size++] = row;
              seen[row] = 1;
            }
            for (let z = 0; z < 3; z++) cross[3 * row + z] += P[z] * w;
            if (pass) continue;
            rhs[row] += w * e;
            for (let z = 0; z <= h; z++) A[n * row + (z < globals ? z : offset + z - globals)] += w * C[z];
          }
        }
      }
      for (let z = 0; z < 3; z++) B[4 * z] += lambda * B[4 * z] + 1e-9;
      if (!factor(B, 3)) return;
      for (let h = 0; h < size; h++) {
        const row = indices[h];
        if (pass) {
          for (let z = 0; z < 3; z++) q[z] -= cross[3 * row + z] * rhs[row];
        } else {
          for (let z = 0; z < 3; z++) tmp[z] = cross[3 * row + z];
          solve(B, tmp);
          for (let z = 0; z < 3; z++) rhs[row] -= tmp[z] * q[z];
          for (let t = 0; t < size; t++) {
            const col = indices[t];
            if (col <= row)
              A[n * row + col] -= tmp[0] * cross[3 * col] + tmp[1] * cross[3 * col + 1] + tmp[2] * cross[3 * col + 2];
          }
        }
      }
      if (pass) {
        solve(B, q);
        for (let z = 0; z < 3; z++) next[3 * j + z] += q[z];
      }
      for (let h = 0; h < size; h++) {
        const row = indices[h];
        seen[row] = 0;
        cross[3 * row] = cross[3 * row + 1] = cross[3 * row + 2] = 0;
      }
    }
    if (!pass) {
      s.poses.forEach((p, i) => {
        const { weight, delta } = prior(p);
        for (let z = 0; z < 3; z++) {
          const row = globals + 6 * i + z;
          A[n * row + row] += weight;
          rhs[row] += weight * delta[z];
        }
      });
      for (let i = 0; i < n; i++) A[i * n + i] += lambda * A[i * n + i] + 1e-9;
      if (anchor !== undefined) {
        // Penalize poorly observable radial/decentring terms and depth-scale drift.
        // These are the same quadratic terms used for step acceptance below.
        for (const [i, w, v] of [
          [0, 3.5, c.focal - anchor],
          [4, 1e6, l.k2],
          [5, 5e9, l.p1],
          [6, 5e9, l.p2],
        ]) {
          A[i * n + i] += w;
          rhs[i] -= w * v;
        }
      }
      if (!factor(A, n)) return;
      solve(A, rhs);
    }
  }
  const poses = s.poses.map((p, i) => {
    const k = globals + 6 * i;
    return {
      ...p,
      center: p.center.map((v, j) => v + rhs[k + j]),
      rotation: rotated(p.rotation, rhs[k + 3], rhs[k + 4], rhs[k + 5]),
    };
  });
  return {
    poses,
    xyz: next,
    camera: { ...c, focal: c.focal + rhs[0], cx: c.cx + rhs[1], cy: c.cy + rhs[2] },
    lens: { ...l, k1: l.k1 + rhs[3], k2: l.k2 + rhs[4], p1: l.p1 + rhs[5], p2: l.p2 + rhs[6] },
  };
}

export async function optimizeRTK(
  poses: Station[],
  xyz: Float64Array,
  camera: Camera,
  points: Reconstruction['points'],
  features: Features[],
  signal: AbortSignal,
  progress: (i: number) => void,
): Promise<(State & { errors: Float64Array; before: number; after: number }) | undefined> {
  if (
    poses.length < 8 ||
    poses.length > 5000 ||
    points.length < 100 ||
    poses.some((v) => !(v.sigma > 0 && v.sigma <= 0.15))
  )
    return;
  if (poses.length > 256) return regional(poses, xyz, camera, points, features, signal, progress);
  let s: State = { poses, camera, xyz, lens: { k1: 0, k2: 0, p1: 0, p2: 0, skew: 0 } };
  // Only regularise blocks with diverse viewing angles. Parallel-axis
  // flights and small jobs stay on the original estimator.
  const axis = poses[0].rotation.slice(6);
  const anchor =
    poses.length >= 32 && poses.filter((p) => dot(axis, p.rotation.slice(6)) < 0.96).length >= 4
      ? camera.focal
      : undefined;
  const metricOf = (t: State, errors?: Float64Array) => {
    const v = evaluate(t, points, features, errors);
    if (anchor !== undefined)
      v.loss += 3.5 * (t.camera.focal - anchor) ** 2 + 1e6 * t.lens.k2 ** 2 + 5e9 * (t.lens.p1 ** 2 + t.lens.p2 ** 2);
    return v;
  };
  const start = metricOf(s);
  let score = start,
    lambda = 0.00001;
  if (!Number.isFinite(start.loss)) return;
  for (let iter = 0; iter < 14; iter++) {
    progress(iter);
    const trial = await step(s, points, features, lambda, anchor, signal);
    if (!trial) break;
    const metric = metricOf(trial);
    if (metric.loss >= score.loss) {
      lambda *= 10;
      continue;
    }
    const change = 1 - metric.loss / score.loss;
    score = metric;
    s = trial;
    lambda = Math.max(1e-10, lambda * 0.2);
    if (change < 1e-6) break;
  }
  if (poses.length >= 32) {
    const local = localRotations(s, points, features),
      metric = metricOf(local);
    if (metric.loss < score.loss && metric.rms <= score.rms) s = local;
  }
  const { camera: c, lens: l } = s;
  const errors = new Float64Array(points.length);
  const end = metricOf(s, errors);
  if (!(
    end.loss < start.loss &&
    end.rms <= start.rms * 1.03 &&
    Math.abs(c.focal / camera.focal - 1) < 0.1 &&
    Math.hypot(c.cx - camera.cx, c.cy - camera.cy) < 0.05 * Math.max(c.width, c.height) &&
    Math.abs(l.k1) < 0.4 &&
    Math.abs(l.k2) < 0.8 &&
    Math.hypot(l.p1, l.p2) < 0.03
  ))
    return;
  return { ...s, errors, before: start.rms, after: end.rms };
}

// Calibrate the remaining radial residual per sensor against the shared
// rectified pinhole. Hold out whole tracks and cap displacement at the edge.
export function sensorLenses(s: State, groups: string[], points: Reconstruction['points'], features: Features[]) {
  // Permit a residual correction on a single sensor only with ample
  // support. The held-out observations never contribute to the fit.
  const single = new Set(groups).size < 2;
  if (single && groups.length < 32) return;
  const rows = new Map<string, { xx: number; xy: number; test: number; gain: number; count: number }>();
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < points.length; j++) {
      if (Number(j % 5 === 0) !== pass) continue;
      for (const [i, k] of points[j].track) {
        const id = groups[i];
        const r = rows.get(id) ?? { xx: 0, xy: 0, test: 0, gain: 0, count: 0 };
        const { x, y, h, side, u, v } = project(s, j, i),
          p = features[i].keypoints;
        const a = x * h * side,
          b = y * h * side,
          ex = p[6 * k] - u,
          ey = p[6 * k + 1] - v;
        if (Math.hypot(ex, ey) > 3 || h < 0.015) continue;
        if (pass === 0) {
          r.xx += a * a + b * b;
          r.xy += a * ex + b * ey;
          rows.set(id, r);
        } else if (r.xx) {
          const m = Math.max(-0.01, Math.min(0.01, r.xy / r.xx));
          r.test += ex * ex + ey * ey;
          r.gain += 2 * m * (a * ex + b * ey) - m * m * (a * a + b * b);
          r.count++;
        }
      }
    }
  }
  const lenses = groups.map((id) => {
    const r = rows.get(id);
    if (!r || r.count < (single ? 300 : 60) || r.gain <= (single ? 0.02 : 0.005) * r.test || !r.xx) return s.lens;
    return { ...s.lens, k1: s.lens.k1 + Math.max(-0.01, Math.min(0.01, r.xy / r.xx)) };
  });
  return lenses.some((l) => l !== s.lens) ? lenses : undefined;
}

export function applyRTK(
  result: NonNullable<Awaited<ReturnType<typeof optimizeRTK>>>,
  rec: Reconstruction,
  features: Features[],
  lenses?: Lens[],
) {
  const { camera: c, poses, xyz, errors } = result;
  const origin = poses[0].center;
  rec.camera = c;
  poses.forEach(({ rotation: r, center }, i) => {
    const delta = origin.map((x, k) => x - center[k]);
    rec.images[i].R = new Float64Array(r);
    rec.images[i].t = [dot(r, delta), dot(r.slice(3), delta), dot(r.slice(6), delta)];
  });
  rec.points.forEach((p, j) => {
    p.xyz = [xyz[j * 3] - origin[0], xyz[j * 3 + 1] - origin[1], xyz[j * 3 + 2] - origin[2]];
    p.error = errors[j];
  });
  const side = Math.max(c.width, c.height);
  for (const [i, { keypoints: f }] of features.entries()) {
    const l = lenses?.[i] ?? result.lens;
    for (let k = 0; k < f.length; k += 6) {
      const a = (f[k] - c.width / 2) / side,
        b = (f[k + 1] - c.height / 2) / side;
      let x = a,
        y = b;
      for (let j = 0; j < 10; j++) {
        const r = x * x + y * y,
          m = 1 + r * (l.k1 + l.k2 * r);
        const u = (a - 2 * l.p1 * x * y - l.p2 * (r + 2 * x * x)) / m;
        y = (b - 2 * l.p2 * x * y - l.p1 * (r + 2 * y * y)) / m;
        x = u;
      }
      f[k] = x * side + c.width / 2;
      f[k + 1] = y * side + c.height / 2;
    }
  }
}

// Local Schur systems stay below 192 cameras. Blend point estimates on
// overlaps, keep one pose per core and accept only a global improvement.
async function regional(
  poses: Station[],
  xyz: Float64Array,
  camera: Camera,
  points: Reconstruction['points'],
  features: Features[],
  signal: AbortSignal,
  progress: (i: number) => void,
) {
  const groups = blocks(poses.map((p) => p.target));
  const adjacent = poses.map(() => [] as number[]);
  points.forEach((q, j) => q.track.forEach(([i]) => adjacent[i].push(j)));
  const initial: State = { poses, camera, xyz, lens: { k1: 0, k2: 0, p1: 0, p2: 0, skew: 0 } };
  const before = evaluate(initial, points, features);
  const centers = poses.slice(),
    next = xyz.slice(),
    weights = new Uint32Array(points.length);
  const accepted: State[] = [];
  for (const [batch, { core, ids }] of groups.entries()) {
    signal.throwIfAborted();
    const local = new Map(ids.map((id, i) => [id, i]));
    const keep: number[] = [];
    const selected: typeof points = [];
    for (const j of new Set(core.flatMap((i) => adjacent[i]))) {
      const track = points[j].track
        .filter(([i]) => local.has(i))
        .map(([i, k]) => [local.get(i)!, k] as [number, number]);
      if (track.length < 2) continue;
      keep.push(j);
      selected.push({ ...points[j], track });
    }
    const coords = new Float64Array(3 * keep.length);
    keep.forEach((j, i) => coords.set(xyz.subarray(3 * j, 3 * j + 3), 3 * i));
    const r = await optimizeRTK(
      ids.map((i) => poses[i]),
      coords,
      camera,
      selected,
      ids.map((i) => features[i]),
      signal,
      (k) => progress(Math.floor((14 * batch + k) / groups.length)),
    );
    if (!r) return;
    core.forEach((id, i) => (centers[id] = r.poses[i]));
    keep.forEach((j, i) => {
      const n = ++weights[j];
      for (let k = 0; k < 3; k++) next[3 * j + k] += (r.xyz[3 * i + k] - next[3 * j + k]) / n;
    });
    accepted.push({ camera: r.camera, lens: r.lens, poses: [], xyz: new Float64Array() });
  }
  const median = (f: (s: State) => number) => accepted.map(f).sort((a, b) => a - b)[accepted.length >> 1];
  const c = {
    ...camera,
    focal: median((s) => s.camera.focal),
    cx: median((s) => s.camera.cx),
    cy: median((s) => s.camera.cy),
  };
  const l = {
    k1: median((s) => s.lens.k1),
    k2: median((s) => s.lens.k2),
    p1: median((s) => s.lens.p1),
    p2: median((s) => s.lens.p2),
    skew: 0,
  };
  const state = { camera: c, lens: l, poses: centers, xyz: next };
  const errors = new Float64Array(points.length);
  const after = evaluate(state, points, features, errors);
  if (after.rms <= before.rms * 1.03 && after.loss < before.loss)
    return { ...state, errors, before: before.rms, after: after.rms };
}

// One local rotation adjustment per station after the shared solve. RTK
// centres and intrinsics remain fixed. Verify whole tracks withheld here.
function localRotations(s: State, points: Reconstruction['points'], features: Features[]) {
  const rows = s.poses.map(() => ({
    N: new Float64Array(9),
    rhs: new Float64Array(3),
    n: 0,
    tests: 0,
    pre: 0,
    post: 0,
  }));
  const trial = { ...s, poses: s.poses.slice() };
  for (let j = 0; j < points.length; j++)
    if (j % 5 !== 0)
      for (const [i, k] of points[j].track) {
        const { a, b, u, v, d } = project(s, j, i),
          r = rows[i],
          key = features[i].keypoints;
        const du = key[6 * k] - u,
          dv = key[6 * k + 1] - v;
        if (!(d > 0 && Math.hypot(du, dv) < 3)) continue;
        const jac = [
          [-a * b, 1 + a * a, -b],
          [-1 - b * b, a * b, a],
        ];
        for (let x = 0; x < 3; x++) {
          r.rhs[x] += (jac[0][x] * du + jac[1][x] * dv) / s.camera.focal;
          for (let y = 0; y < 3; y++) r.N[3 * x + y] += jac[0][x] * jac[0][y] + jac[1][x] * jac[1][y];
        }
        r.n++;
      }
  rows.forEach(({ N, rhs, n }, i) => {
    if (n < 120) return;
    for (let k = 0; k < 3; k++) N[k * 4] += 0.01 * n;
    if (!factor(N, 3)) return;
    solve(N, rhs);
    if (Math.hypot(...rhs) * s.camera.focal > 0.4) return;
    const p = s.poses[i];
    trial.poses[i] = { ...p, rotation: rotated(p.rotation, rhs[0], rhs[1], rhs[2]) };
  });
  for (let j = 0; j < points.length; j += 5)
    for (const [i, k] of points[j].track) {
      const r = rows[i],
        key = features[i].keypoints;
      const err = (state: State) => {
        const { u, v } = project(state, j, i);
        return Math.min(9, (key[6 * k] - u) ** 2 + (key[6 * k + 1] - v) ** 2);
      };
      r.pre += err(s);
      r.post += err(trial);
      r.tests++;
    }
  rows.forEach((r, i) => {
    if (r.tests < 30 || !(r.post < 0.99 * r.pre)) trial.poses[i] = s.poses[i];
  });
  return trial;
}
