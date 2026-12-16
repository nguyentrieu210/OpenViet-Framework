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
  denseEngines?: string[];
  denseResumed?: boolean;
  error: number;
  registered: number;
  total: number;
  unregistered: number[];
  seconds: number;
  faces?: number;
  coverage?: number;
  resumed?: boolean;
  config: {
    acceleration?: { device: string; extraction: string; matching: string; reason?: string };
    mode: string;
    memoryMiB: number;
    side: number;
    threads: number;
    stage: string;
    pairs: string;
  };
  fit: {
    mode: string;
    epsg?: number;
    height?: string;
    xy?: number;
    z?: number;
    rejected?: string[];
    residuals?: { id: string; distance_m: number }[];
  };
  grid?: { left: number; top: number; gsd: number; width: number; height: number };
  warnings: string[];
  points: number[][];
  cameras: { index: number; center: number[] }[];
  files: Record<string, string>;
  dsmRange?: number[];
  dtmRange?: number[];
};
export type Run = { report: Result; files: Map<string, File>; webOrtho?: boolean; local: boolean };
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
    !Array.isArray(v.warnings) ||
    !Array.isArray(v.points) ||
    !v.points.every((a: unknown) => vector(a, 6)) ||
    !Array.isArray(v.cameras) ||
    !v.cameras.every((a: { center: unknown }) => vector(a.center, 3)) ||
    !Array.isArray(v.unregistered) ||
    !Number.isFinite(v.error) ||
    !Number.isFinite(v.seconds) ||
    Object.keys(v.files).some(
      (f) => !/^(sparse\.zip|cloud\.ply|model\.(obj|mtl)|texture\.png|(ortho|dtm|dsm)\.(png|tif))$/.test(f),
    )
  )
    throw Error('Kết quả sai phiên bản, dự án hoặc lần chạy.');
  return v;
}
