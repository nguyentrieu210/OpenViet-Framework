import type { Quality } from './quality';
export type XY = [number, number];
export function metrics(points: XY[]) {
  let distance = 0,
    twice = 0;
  for (const [i, [x, y]] of points.entries()) {
    const [u, v] = points[(i + 1) % points.length];
    if (i + 1 < points.length) distance += Math.hypot(u - x, v - y);
    twice += (x - points[0][0]) * (v - points[0][1]) - (y - points[0][1]) * (u - points[0][0]);
  }
  return { distance, area: Math.abs(twice) / 2 };
}
export type Result = {
  id: string;
  project: string;
  source: string;
  status: 'complete' | 'rejected';
  colmap: string;
  ties: number;
  dense?: number;
  densePairs?: number;
  denseGsd?: number;
  consistency?: { tested: number; outliers: number };
  denseEngines?: string[];
  denseResumed?: boolean;
  error: number;
  registered: number;
  total: number;
  unregistered: number[];
  seconds: number;
  faces?: number;
  coverage?: number;
  observed?: number;
  conflicts?: { kept: number; missing: number };
  extraPairs?: number;
  resumed?: boolean;
  config: {
    quality?: Quality;
    deformation?: ReturnType<typeof import('./precision').deformation>;
    spillBytes?: number;
    rtkBundle?: boolean;
    sensorLenses?: Record<number, NonNullable<import('./project').Profile['lens']>>;
    calibration?: { before: number; after: number } | null;
    atlas?: { gpuViews: number; bufferBytes: number };
    sourceBlock?: number;
    riskFraction?: number;
    extraction?: number;
    gpuRequested?: boolean;
    lens?: import('./project').Profile['lens'];
    camera?: import('colmap-wasm').Camera;
    gpsSigma?: number;
    gcpSigma?: number;
    alignmentPixels?: number;
    densePixels?: number;
    orthoPixels?: number;
    orthoAlgorithm?: number;
    /** SPEC 118: metres per original photo pixel at the median depth; absent before SPEC 118. */
    nativeGsd?: number;
    acceleration?: { device: string; extraction: string; matching: string; reason?: string };
    mode: string;
    memoryMiB: number;
    side: number;
    threads: number;
    stage: string;
    pairs: string;
    focalSource?: 'user' | 'exif' | 'estimated';
    pairing?: 'sequence' | 'gps' | 'all';
    freeMiB?: number;
  };
  fit: {
    mode: string;
    epsg?: number;
    height?: string;
    xy?: number;
    z?: number;
    rejected?: string[];
    residuals?: { id: string; distance_m: number }[];
    /** Residuals in metres in the result system (SPEC 116). */
    markers?: {
      id: string;
      role: 'control' | 'check';
      dx: number;
      dy: number;
      dz: number;
      east?: number;
      north?: number;
      rays: number;
    }[];
    cameras?: { index: number; dx: number; dy: number; dz: number }[];
  };
  stages?: { name: string; seconds: number }[];
  grid?: { left: number; top: number; gsd: number; width: number; height: number };
  warnings: string[];
  points: number[][];
  cameras: { index: number; center: number[]; rotation?: number[] }[];
  files: Record<string, string>;
  orthoGrid?: Result['grid'];
  demResumed?: boolean;
  dsmRange?: number[];
  dtmRange?: number[];
};
export type Run = { report: Result; files: Map<string, File>; webOrtho?: boolean; local: boolean };
/**
 * SPEC 118 T032, T037: `run` without its Ortho. The Blobs leave `run.files` itself, so every holder of that Map lets
 * them go; report.json is rebuilt from what is left, so Xuất… exports and Mở kết quả reopens a whole result.
 */
export function dropOrtho(run: Run): Run {
  const report: Result = {
    ...run.report,
    orthoGrid: undefined,
    config: {
      ...run.report.config,
      deformation: undefined,
      spillBytes: undefined,
      atlas: undefined,
      orthoPixels: undefined,
      orthoAlgorithm: undefined,
      riskFraction: undefined,
    },
    files: Object.fromEntries(Object.entries(run.report.files).filter(([name]) => !name.startsWith('ortho.'))),
  };
  for (const name of run.files.keys()) if (name.startsWith('ortho.')) run.files.delete(name);
  run.files.set('report.json', new File([JSON.stringify(report)], 'report.json', { type: 'application/json' }));
  return { ...run, report, webOrtho: false };
}
export function parseResult(json: string, snapshot: { id: string; source: string }, job?: string): Result {
  const v = JSON.parse(json);
  const vector = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
  if (
    v.version !== 1 ||
    v.project !== snapshot.id ||
    v.source !== snapshot.source ||
    (job && v.id !== job) ||
    !v.id ||
    !['complete', 'rejected'].includes(v.status) ||
    !v.fit ||
    !v.config ||
    !v.files ||
    typeof v.files !== 'object' ||
    Array.isArray(v.files) ||
    Object.values(v.files).some((sum) => typeof sum !== 'string' || !/^[a-f0-9]{64}$/.test(sum)) ||
    !Array.isArray(v.warnings) ||
    !Array.isArray(v.points) ||
    !v.points.every((a: unknown) => vector(a, 6)) ||
    !Array.isArray(v.cameras) ||
    !v.cameras.every((a: { center: unknown }) => vector(a.center, 3)) ||
    !Array.isArray(v.unregistered) ||
    !Number.isFinite(v.error) ||
    !Number.isFinite(v.seconds) ||
    Object.keys(v.files).some(
      (f) =>
        !/^(ortho\.(sources|quality)|sparse\.zip|cloud\.ply|model\.(obj|mtl)|texture\.png|(ortho|dtm|dsm)\.(png|tif))$/.test(
          f,
        ),
    )
  )
    throw Error('Kết quả sai phiên bản, dự án hoặc lần chạy.');
  const grid = v.grid;
  const raster = Object.keys(v.files).some((name) => /^(ortho|dtm|dsm)\.(png|tif)$/.test(name));
  if (
    (raster && (v.status !== 'complete' || !Number.isSafeInteger(v.fit.epsg) || v.fit.epsg <= 0 || !grid)) ||
    [grid, v.orthoGrid].some(
      (grid) =>
        grid != null &&
        (!Number.isFinite(grid.left) ||
          !Number.isFinite(grid.top) ||
          !Number.isFinite(grid.gsd) ||
          grid.gsd <= 0 ||
          !Number.isSafeInteger(grid.width) ||
          grid.width <= 0 ||
          !Number.isSafeInteger(grid.height) ||
          grid.height <= 0),
    )
  )
    throw Error('Kết quả bản đồ thiếu định vị, không đạt kiểm tra hoặc sai lưới đo.');
  // SPEC 116 fields are optional; when present they must be well formed.
  const table = (a: unknown, row: (x: Record<string, unknown>) => boolean) =>
    a === undefined || (Array.isArray(a) && a.every((x) => x && typeof x === 'object' && row(x)));
  const finite = (x: Record<string, unknown>, ...k: string[]) => k.every((key) => Number.isFinite(x[key]));
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (
    !table(
      v.stages,
      (x) => typeof x.name === 'string' && !!x.name && finite(x, 'seconds') && (x.seconds as number) >= 0,
    ) ||
    !table(
      v.fit.markers,
      (x) =>
        typeof x.id === 'string' &&
        ['control', 'check'].includes(x.role as string) &&
        finite(x, 'dx', 'dy', 'dz') &&
        count(x.rays),
    ) ||
    !table(v.fit.cameras, (x) => count(x.index) && finite(x, 'dx', 'dy', 'dz')) ||
    ![undefined, 'user', 'exif', 'estimated'].includes(v.config.focalSource) ||
    ![undefined, 'sequence', 'gps', 'all'].includes(v.config.pairing) ||
    (v.config.freeMiB !== undefined && !(Number.isFinite(v.config.freeMiB) && v.config.freeMiB >= 0))
  )
    throw Error('Bảng báo cáo (thời gian, sai số mốc, sai số camera hoặc cấu hình) sai dạng.');
  return v;
}
