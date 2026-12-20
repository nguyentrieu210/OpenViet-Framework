import { intersectMedian } from './blocks';
import { Matrix, SingularValueDecomposition as SVD, determinant, solve } from 'ml-matrix';
import { warp } from './stereo';
import proj4 from 'proj4';
import type { Reconstruction } from 'colmap-wasm';
import type { Params } from './project';
import type { Photo } from './photos';
import type { Result } from './results';
import { checkMarkers, similarityCrs } from './survey';

export type View = { index: number; center: number[]; r: Matrix };
type Control = { local: number[]; target: number[]; id: string; index?: number; sigma?: number; rays?: number };
type Residual = { dx: number; dy: number; dz: number };
// SPEC 116 FR-1168: per-marker and per-camera residuals of the same fit, metres in its CRS.
export type Fit = Result['fit'] & {
  markers?: (Residual & { id: string; role: 'control' | 'check'; rays: number })[];
  cameras?: (Residual & { index: number })[];
};
const sub = (x: number[], y: number[]) => x.map((v, i) => v - y[i]);
const add = (x: number[], y: number[]) => x.map((v, i) => v + y[i]);
const mul = (x: number[], k: number) => x.map((v) => v * k);
const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0);
const mean = (points: number[][]) => mul(points.reduce(add), 1 / points.length);
const rotate = (r: Matrix, x: number[]) => r.mmul(Matrix.columnVector(x)).to1DArray();

// Rigid rotation and a single positive scale. Never fit independent check points.
function similarity(controls: Control[], weights = controls.map(() => 1)) {
  if (controls.length < 3) throw Error('Cần ít nhất ba mốc hoặc ba vị trí GPS đã căn.');
  const sum = weights.reduce((a, b) => a + b);
  const center = (key: 'local' | 'target') => mul(controls.map((c, i) => mul(c[key], weights[i])).reduce(add), 1 / sum);
  const a = center('local'),
    b = center('target');
  const source = new Matrix(controls.map((c, i) => mul(sub(c.local, a), Math.sqrt(weights[i]))));
  const target = new Matrix(controls.map((c, i) => mul(sub(c.target, b), Math.sqrt(weights[i]))));
  const svd = new SVD(target.transpose().mmul(source));
  const u = svd.leftSingularVectors,
    v = svd.rightSingularVectors.transpose();
  if (!(svd.diagonal[1] > 1e-6 * svd.diagonal[0]))
    throw Error('Các vị trí định vị thẳng hàng. Bổ sung ảnh ở tuyến bay khác.');
  const sign = determinant(u.mmul(v)) < 0 ? -1 : 1;
  const r = u.mmul(Matrix.diag([1, 1, sign])).mmul(v);
  const scale = dot(svd.diagonal, [1, 1, sign]) / source.norm() ** 2;
  if (!Number.isFinite(scale) || scale <= 0) throw Error('Không xác định được tỉ lệ mô hình.');
  return {
    transform: (p: number[]) => add(b, mul(rotate(r, sub(p, a)), scale)),
    r,
    scale,
    inverse: (q: number[]) => add(a, mul(rotate(r.transpose(), sub(q, b)), 1 / scale)),
  };
}

// Block-coordinate bundle adjustment with fixed rotations and intrinsics.
// Update points and camera translations in reconstruction units. Refit the
// similarity between sweeps. Independent check observations never enter here.
function refine(
  rec: Reconstruction,
  features: import('colmap-wasm').Features[],
  ids: number[],
  controls: Control[],
  frame: ReturnType<typeof similarity>,
  sigma: number,
  anchors: { index: number; target: number[]; u: number; v: number; sigma: number }[],
) {
  const { camera: c, images } = rec;
  const normals = images.map(() => new Float64Array(9));
  // Symmetric normal matrix (a,b,c,d,e,f) and RHS.
  const equation = (n: Float64Array, j: number[], r: number, w: number) => {
    const [x, y, z] = j;
    n[0] += w * x * x;
    n[1] += w * x * y;
    n[2] += w * x * z;
    n[3] += w * y * y;
    n[4] += w * y * z;
    n[5] += w * z * z;
    n[6] += w * x * r;
    n[7] += w * y * r;
    n[8] += w * z * r;
  };
  const step = (n: Float64Array) => {
    const [a, b, c, d, e, f, x, y, z] = n;
    const A = d * f - e * e,
      B = c * e - b * f,
      C = b * e - c * d,
      D = a * f - c * c,
      E = b * c - a * e,
      F = a * d - b * b;
    const det = a * A + b * B + c * C;
    if (!(det > 1e-12 * (a + d + f) ** 3)) return [0, 0, 0];
    return mul([A * x + B * y + C * z, B * x + D * y + E * z, C * x + E * y + F * z], 0.5 / det);
  };
  const observe = (i: number, p: number[], u: number, v: number, point?: Float64Array, accuracy = 0) => {
    const { R, t } = images[i];
    if (!R || !t) return 0;
    const [x, y, z] = p;
    const depth = R[6] * x + R[7] * y + R[8] * z + t[2];
    if (!(depth > 0)) throw Error('Điểm sau camera khi tối ưu.');
    const k = c.focal / depth;
    let err = 0;
    for (const a of [0, 1]) {
      const h = a * 3;
      const px = k * (R[h] * x + R[h + 1] * y + R[h + 2] * z + t[a]);
      const residual = (a ? v - c.cy : u - c.cx) - px;
      err += residual ** 2;
      const w = Math.min(1, 2 / Math.max(1, Math.abs(residual))) / (1 + ((accuracy * k) / frame.scale) ** 2);
      const j = [a ? 0 : k, a ? k : 0, -px / depth];
      equation(normals[i], j, residual, w);
      if (point)
        equation(
          point,
          [0, 1, 2].map((l) => j[a] * R[h + l] + j[2] * R[6 + l]),
          residual,
          w,
        );
    }
    return Math.sqrt(err);
  };
  const point = new Float64Array(9);
  for (let pass = 0; pass <= 4; pass++) {
    normals.forEach((n) => n.fill(0));
    for (const q of rec.points) {
      point.fill(0);
      let error = 0;
      for (const [i, k] of q.track)
        error += observe(i, q.xyz, features[i].keypoints[6 * k], features[i].keypoints[6 * k + 1], point);
      if (pass === 4) q.error = error / q.track.length;
      else if (pass % 2 === 0) q.xyz = add(q.xyz, step(point)) as typeof q.xyz;
    }
    if (pass % 2 === 0) continue;
    for (const a of anchors) observe(ids.indexOf(a.index), frame.inverse(a.target), a.u, a.v, undefined, a.sigma);
    for (const fix of controls) {
      if (fix.index === undefined) continue;
      const i = ids.indexOf(fix.index),
        im = images[i];
      const target = mul(rotate(Matrix.from1DArray(3, 3, Array.from(im.R!)), frame.inverse(fix.target)), -1);
      const diff = sub(target, im.t!);
      const accuracy = fix.sigma ?? sigma;
      const weight =
        (frame.scale / accuracy) ** 2 *
        Math.min(1, (3 * accuracy) / (frame.scale * Math.max(1e-12, Math.hypot(...diff))));
      for (let j = 0; j < 3; j++) equation(normals[i], [+(j === 0), +(j === 1), +(j === 2)], diff[j], weight);
    }
    images.forEach((im, i) => {
      if (im.registered && im.t) im.t = add(im.t, step(normals[i])) as typeof im.t;
    });
  }
}

export function locate(
  rec: Reconstruction,
  ids: number[],
  photos: Photo[],
  params: Params,
  sx: number,
  sy: number,
  features?: import('colmap-wasm').Features[],
): { transform: (p: number[]) => number[]; views: View[]; passed: boolean; fit: Fit } {
  const { camera, images } = rec,
    { mode, epsg, height } = params.ref;
  const views: View[] = [];
  for (const [i, im] of images.entries()) {
    if (!im.registered || !im.R || !im.t) continue;
    const r = Matrix.from1DArray(3, 3, Array.from(im.R));
    views.push({ index: ids[i], r, center: rotate(r.transpose(), mul(im.t, -1)) });
  }
  if (views.length < 3 || rec.points.length < 10)
    throw Error('Chưa đủ điểm chung. Chọn ảnh chụp liên tiếp hoặc ghép tất cả cặp.');
  const relative = {
    transform: (p: number[]) => p,
    views,
    passed: true,
    fit: { mode: 'relative' } as Result['fit'],
  };
  if (mode === 'relative') return relative;
  const controls: Control[] = [],
    checks: Control[] = [];
  const fit: Fit = { mode, epsg, height };
  const { lens, gpsSigma = 0, gcpSigma = 0.03 } = params.profile;
  const anchors: Parameters<typeof refine>[6] = [];
  if (!(gpsSigma >= 0 && gpsSigma <= 1000 && gcpSigma > 0 && gcpSigma <= 1000))
    throw Error('Kiểm tra sai số GPS và GCP.');
  if (mode === 'gps') {
    const fixes = views.flatMap((v) => {
      const p = photos[v.index].position;
      return p && p.altitude != null && Number.isFinite(p.altitude)
        ? [{ v, lon: p.longitude, lat: p.latitude, z: p.altitude }]
        : [];
    });
    if (fixes.length < 3) throw Error('Thiếu GPS có độ cao ở các ảnh đã căn. Chọn Đám mây 3D hoặc thêm mốc đo.');
    const zone = Math.min(60, Math.floor((fixes[0].lon + 180) / 6) + 1),
      south = fixes[0].lat < 0;
    fit.epsg = (south ? 32700 : 32600) + zone;
    fit.height = 'GPS ảnh · chưa kiểm định hệ cao';
    const utm = proj4('+proj=utm +zone=' + zone + (south ? ' +south' : '') + ' +datum=WGS84 +units=m');
    for (const { v, lon, lat, z } of fixes)
      controls.push({
        local: v.center,
        target: [...utm.forward([lon, lat]), z],
        id: String(v.index + 1),
        index: v.index,
      });
  } else {
    checkMarkers(params.marks, photos.length);
    similarityCrs(epsg, height);
    for (const m of params.marks) {
      const lhs = Matrix.zeros(3, 3),
        rhs = Matrix.zeros(3, 1);
      const directions: { o: number[]; d: number[] }[] = [];
      let n = 0;
      for (const [i, x, y] of m.observations) {
        const v = views.find((view) => view.index === i);
        if (!v) continue;
        if (x * sx >= camera.width || y * sy >= camera.height) throw Error('Dấu đo ngoài khung ảnh.');
        let u = x * sx,
          t = y * sy;
        if (lens) {
          const w = camera.width / sx,
            h = camera.height / sy,
            side = Math.max(w, h);
          const a = (x - w / 2) / side,
            b = (y - h / 2) / side;
          let p = a,
            q = b;
          for (let j = 0; j < 12; j++) {
            const [s, r] = warp(p, q, lens);
            p += a - s;
            q += b - r;
          }
          const [s, r] = warp(p, q, lens);
          if (!(Math.hypot(s - a, r - b) * side < 0.1)) throw Error('Hiệu chỉnh camera không hội tụ tại mốc.');
          u = (p * side + w / 2) * sx;
          t = (q * side + h / 2) * sy;
        }
        if (m.role === 'control') anchors.push({ index: i, u, v: t, target: m.xyz, sigma: m.sigma ?? gcpSigma });
        const d = rotate(v.r.transpose(), [u - camera.cx, t - camera.cy, camera.focal]);
        const ray = Matrix.columnVector(mul(d, 1 / Math.hypot(...d)));
        const projection = Matrix.eye(3).sub(ray.mmul(ray.transpose()));
        directions.push({ o: v.center, d: ray.to1DArray() });
        lhs.add(projection);
        rhs.add(projection.mmul(Matrix.columnVector(v.center)));
        n++;
      }
      if (n < 2 || new SVD(lhs).condition > 1e6)
        throw Error('Mốc ' + m.id + ' cần hai ảnh đã căn có góc nhìn khác nhau.');
      const local = intersectMedian(directions, solve(lhs, rhs).to1DArray());
      (m.role === 'check' ? checks : controls).push({ local, target: m.xyz, id: m.id, rays: n, sigma: m.sigma });
    }
    if (!checks.length) throw Error('Cần ít nhất một điểm kiểm độc lập.');
  }
  const joint = controls.slice();
  if (mode === 'gcp' && gpsSigma) {
    if (params.ref.heightKind !== 'ellipsoidal') throw Error('Phối hợp GPS và GCP cần cùng hệ cao ellipsoid.');
    const utm = proj4('+proj=utm +zone=' + (epsg % 100) + (epsg >= 32700 ? ' +south' : '') + ' +datum=WGS84 +units=m');
    for (const v of views) {
      const p = photos[v.index].position;
      if (p && p.altitude != null && Number.isFinite(p.altitude))
        joint.push({
          local: v.center,
          target: [...utm.forward([p.longitude, p.latitude]), p.altitude],
          id: String(v.index + 1),
          index: v.index,
        });
    }
  }
  for (const c of joint) if (c.index !== undefined && gpsSigma) c.sigma = photos[c.index].rtkSigma ?? gpsSigma;
  const uncertainty = (c: Control) => c.sigma ?? (c.index === undefined ? gcpSigma : gpsSigma);
  let frame = similarity(controls);
  if (gpsSigma || (params.profile.gcpSigma && mode === 'gcp')) {
    for (let k = 0; k < 4; k++)
      frame = similarity(
        joint,
        joint.map((c) => {
          const s = uncertainty(c),
            d = Math.hypot(...sub(frame.transform(c.local), c.target));
          return Math.min(1, (3 * s) / Math.max(1e-10, d)) / (s * s);
        }),
      );
    if (features) {
      const trial = structuredClone(rec);
      refine(trial, features, ids, joint, frame, gpsSigma, anchors);
      const err = (r: Reconstruction) => r.points.reduce((n, q) => n + q.error, 0) / r.points.length;
      if (!(err(trial) <= Math.max(1.5, 1.1 * err(rec))))
        throw Error('Sai số chiếu lại tăng cao. Kiểm tra trọng số GPS và GCP.');
      const result = locate(trial, ids, photos, params, sx, sy);
      Object.assign(rec, trial);
      return result;
    }
  }
  const { r, transform } = frame;
  const error = (c: Control) => sub(transform(c.local), c.target);
  const residuals = (checks.length ? checks : controls).map(error);
  fit.xy = Math.sqrt(residuals.reduce((s, [x, y]) => s + x * x + y * y, 0) / residuals.length);
  fit.z = Math.sqrt(residuals.reduce((s, [, , z]) => s + z * z, 0) / residuals.length);
  fit.residuals = checks.map((c, i) => ({ id: c.id, distance_m: Math.hypot(...residuals[i]) }));
  const table = (c: Control) => {
    const [dx, dy, dz] = error(c);
    return { dx, dy, dz, east: c.target[0], north: c.target[1] };
  };
  if (joint.some((c) => c.index !== undefined))
    fit.cameras = joint.filter((c) => c.index !== undefined).map((c) => ({ index: c.index!, ...table(c) }));
  if (mode === 'gcp')
    fit.markers = [
      ...controls.map((c) => ({ id: c.id, role: 'control' as const, ...table(c), rays: c.rays! })),
      ...checks.map((c) => ({ id: c.id, role: 'check' as const, ...table(c), rays: c.rays! })),
    ];
  const passed =
    mode === 'gps'
      ? !(
          features &&
          collapsedGPS(
            controls.map((c) => c.target),
            controls.map((c) => transform(c.local)),
            fit.xy,
          )
        )
      : fit.xy <= 0.5 && fit.z <= 0.5 && controls.every((c) => Math.hypot(...error(c)) <= 0.5);
  if (!passed) return { ...relative, fit: { ...fit, epsg: undefined }, passed };
  return {
    transform,
    fit,
    passed,
    views: views.map((v) => ({ ...v, center: transform(v.center), r: v.r.mmul(r.transpose()) })),
  };
}

// With parallel optical axes, the focal length and the scale along the
// viewing direction are ambiguous. Apply the calibrated depth scale to
// BOTH camera centres and tie points, then check every image observation.
export function calibrate(rec: Reconstruction, features: import('colmap-wasm').Features[], focal: number) {
  const { camera, images } = rec;
  if (!(focal > 0.1 * camera.width && focal < 20 * camera.width)) throw Error('Kiểm tra tiêu cự theo pixel ảnh gốc.');
  const axes = images.flatMap((im) => (im.registered && im.R ? [Array.from(im.R.slice(6))] : []));
  if (!axes.length) throw Error('Không đủ ảnh đã căn.');
  const avg = mean(axes),
    axis = mul(avg, 1 / Math.hypot(...avg));
  if (axes.some((d) => dot(d, axis) < 0.9998))
    throw Error(
      'Tiêu cự cố định trên web dành cho chuyến bay có trục máy ảnh song song. Đặt tiêu cự bằng 0 để tự tính.',
    );
  const ratio = focal / camera.focal;
  const adjust = (p: number[]) => add(p, mul(axis, dot(axis, p) * (ratio - 1)));
  for (const im of images) {
    if (!im.registered || !im.R || !im.t) continue;
    const r = Matrix.from1DArray(3, 3, Array.from(im.R));
    im.t = rotate(r, adjust(rotate(r.transpose(), im.t))) as [number, number, number];
  }
  camera.focal = focal;
  let total = 0,
    n = 0;
  for (const q of rec.points) {
    q.xyz = adjust(q.xyz) as [number, number, number];
    let error = 0;
    for (const [i, k] of q.track) {
      const { R, t } = images[i];
      if (!R || !t) throw Error('Thiếu thông số camera.');
      const [x, y, z] = q.xyz;
      const depth = R[6] * x + R[7] * y + R[8] * z + t[2];
      if (depth <= 0) throw Error('Điểm nằm sau máy ảnh.');
      const u = camera.cx + (focal * (R[0] * x + R[1] * y + R[2] * z + t[0])) / depth;
      const v = camera.cy + (focal * (R[3] * x + R[4] * y + R[5] * z + t[1])) / depth;
      error += Math.hypot(u - features[i].keypoints[6 * k], v - features[i].keypoints[6 * k + 1]);
    }
    q.error = error / q.track.length;
    total += error;
    n += q.track.length;
  }
  if (!(total / n <= 1.5))
    throw Error('Tiêu cự không phù hợp với điểm chung. Kiểm tra thông số hoặc đặt 0 để tự tính.');
}

// A few distant poses can dominate the least-squares scale while nearly
// all cameras collapse to one location. Compare robust horizontal spans.
export function collapsedGPS(target: number[][], fit: number[][], rmse: number) {
  if (target.length < 8 || target.length !== fit.length || rmse < 10) return false;
  const span = (rows: number[][]) => {
    const range = (axis: number) => {
      const a = rows.map((r) => r[axis]).sort((x, y) => x - y);
      return a[Math.floor(0.9 * (a.length - 1))] - a[Math.floor(0.1 * (a.length - 1))];
    };
    return Math.hypot(range(0), range(1));
  };
  const reference = span(target);
  return reference >= 20 && rmse > reference * 0.2 && span(fit) < reference * 0.25;
}
