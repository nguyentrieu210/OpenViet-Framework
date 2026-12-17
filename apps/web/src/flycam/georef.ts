import { Matrix, SingularValueDecomposition as SVD, determinant, solve } from 'ml-matrix';
import proj4 from 'proj4';
import type { Reconstruction } from 'colmap-wasm';
import type { Params } from './project';
import type { Photo } from './photos';
import type { Result } from './results';
import { checkMarkers, similarityCrs } from './survey';

export type View = { index: number; center: number[]; r: Matrix };
type Control = { local: number[]; target: number[]; id: string; index?: number; rays?: number };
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
function similarity(controls: Control[]) {
  if (controls.length < 3) throw Error('Cần ít nhất ba mốc hoặc ba vị trí GPS đã căn.');
  const a = mean(controls.map((c) => c.local)),
    b = mean(controls.map((c) => c.target));
  const source = new Matrix(controls.map((c) => sub(c.local, a)));
  const target = new Matrix(controls.map((c) => sub(c.target, b)));
  const svd = new SVD(target.transpose().mmul(source));
  const u = svd.leftSingularVectors,
    v = svd.rightSingularVectors.transpose();
  if (!(svd.diagonal[1] > 1e-6 * svd.diagonal[0]))
    throw Error('Các vị trí định vị thẳng hàng. Bổ sung ảnh ở tuyến bay khác.');
  const sign = determinant(u.mmul(v)) < 0 ? -1 : 1;
  const r = u.mmul(Matrix.diag([1, 1, sign])).mmul(v);
  const scale = dot(svd.diagonal, [1, 1, sign]) / source.norm() ** 2;
  if (!Number.isFinite(scale) || scale <= 0) throw Error('Không xác định được tỉ lệ mô hình.');
  return { transform: (p: number[]) => add(b, mul(rotate(r, sub(p, a)), scale)), r };
}

export function locate(
  rec: Reconstruction,
  ids: number[],
  photos: Photo[],
  params: Params,
  sx: number,
  sy: number,
) {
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
  if (mode === 'gps') {
    const fixes = views.flatMap((v) => {
      const p = photos[v.index].position;
      return p && p.altitude != null && Number.isFinite(p.altitude)
        ? [{ v, lon: p.longitude, lat: p.latitude, z: p.altitude }]
        : [];
    });
    if (fixes.length < 3)
      throw Error('Thiếu GPS có độ cao ở các ảnh đã căn. Chọn Đám mây 3D hoặc thêm mốc đo.');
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
      let n = 0;
      for (const [i, x, y] of m.observations) {
        const v = views.find((view) => view.index === i);
        if (!v) continue;
        if (x * sx >= camera.width || y * sy >= camera.height) throw Error('Dấu đo ngoài khung ảnh.');
        const d = rotate(v.r.transpose(), [x * sx - camera.cx, y * sy - camera.cy, camera.focal]);
        const ray = Matrix.columnVector(mul(d, 1 / Math.hypot(...d)));
        const projection = Matrix.eye(3).sub(ray.mmul(ray.transpose()));
        lhs.add(projection);
        rhs.add(projection.mmul(Matrix.columnVector(v.center)));
        n++;
      }
      if (n < 2 || new SVD(lhs).condition > 1e6)
        throw Error('Mốc ' + m.id + ' cần hai ảnh đã căn có góc nhìn khác nhau.');
      const local = solve(lhs, rhs).to1DArray();
      (m.role === 'check' ? checks : controls).push({ local, target: m.xyz, id: m.id, rays: n });
    }
    if (!checks.length) throw Error('Cần ít nhất một điểm kiểm độc lập.');
  }
  const { r, transform } = similarity(controls);
  const error = (c: Control) => sub(transform(c.local), c.target);
  const residuals = (checks.length ? checks : controls).map(error);
  fit.xy = Math.sqrt(residuals.reduce((s, [x, y]) => s + x * x + y * y, 0) / residuals.length);
  fit.z = Math.sqrt(residuals.reduce((s, [, , z]) => s + z * z, 0) / residuals.length);
  fit.residuals = checks.map((c, i) => ({ id: c.id, distance_m: Math.hypot(...residuals[i]) }));
  const table = (c: Control) => {
    const [dx, dy, dz] = error(c);
    return { dx, dy, dz };
  };
  if (mode === 'gps') fit.cameras = controls.map((c) => ({ index: c.index!, ...table(c) }));
  else
    fit.markers = [
      ...controls.map((c) => ({ id: c.id, role: 'control' as const, ...table(c), rays: c.rays! })),
      ...checks.map((c) => ({ id: c.id, role: 'check' as const, ...table(c), rays: c.rays! })),
    ];
  const passed =
    mode === 'gps' ||
    (fit.xy <= 0.5 && fit.z <= 0.5 && controls.every((c) => Math.hypot(...error(c)) <= 0.5));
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
  if (!(focal > 0.1 * camera.width && focal < 20 * camera.width))
    throw Error('Kiểm tra tiêu cự theo pixel ảnh gốc.');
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
