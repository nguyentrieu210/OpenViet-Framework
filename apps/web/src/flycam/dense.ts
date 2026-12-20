import type { Camera } from 'colmap-wasm';
import type { Result } from './results';
import type { Progress } from './desktop';
import type { Photo } from './photos';
import type { Model } from './browser';
import type { Frame } from './stereo';
export type Input = {
  views: Frame[];
  cam: Camera;
  points: number[][];
  mapped: boolean;
  memory: number;
  threads: number;
  useGPU: boolean;
  strip: number;
  pairs: [number, number, number][];
};
export type Dense = {
  cloud: File;
  // SHA-256 of cloud, absent in checkpoints saved before SPEC 116.
  hash?: string;
  count: number;
  sample: number[][];
  pairs: number;
  grid?: Result['grid'];
  z?: Float32Array;
  ground?: Float32Array;
  coarsened?: boolean;
  observed?: number;
  conflicts?: { kept: number; missing: number };
  extraPairs?: number;
  consistency?: { tested: number; outliers: number };
  engines?: string[];
};

// SPEC 116 FR-1165: each image's two partners with the best overlap and a baseline near 0.19 of
// the depth. The old score used log(1 + shared sparse tracks) for overlap, but that count depends on
// which pairs were matched: GPS matching swapped pairs and lost 3% of the measured DSM. The overlap
// of the two image footprints does not; at least 8 shared tracks still prove it. Both terms are
// measured in image widths, so they hold when bundle adjustment trades focal for depth.
export function densePairs(
  views: Pick<Frame, 'index' | 'center' | 'r'>[],
  pairs: [number, number, number][],
  depth: number,
  cam: Pick<Camera, 'focal' | 'width' | 'height'>,
  partners = 2,
) {
  const candidates = views.map(() => [] as { score: number; tracks: number; other: number }[]);
  const lookup = new Map(views.map((v, i) => [v.index, i]));
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const px = cam.focal / depth;
  for (const [ia, ib, tracks] of pairs) {
    const i = lookup.get(ia),
      j = lookup.get(ib);
    if (i == null || j == null || tracks < 8) continue;
    const a = views[i],
      b = views[j],
      d = b.center.map((v, k) => v - a.center[k]),
      base = Math.hypot(...d),
      // Baseline over depth for a focal of 0.9 image widths, as on the bench set.
      ratio = (base * px) / (0.9 * cam.width),
      overlap =
        (1 - (Math.abs(dot(d, a.r.slice(0, 3))) * px) / cam.width) *
        (1 - (Math.abs(dot(d, a.r.slice(3, 6))) * px) / cam.height);
    if (
      ratio < 0.015 ||
      ratio > 0.75 ||
      !(overlap > 0) ||
      Math.abs(dot(d, a.r.slice(6))) > base * 0.55 ||
      dot(a.r.slice(6), b.r.slice(6)) < 0.8
    )
      continue;
    // Only re-rank supplementary baselines; keep the original cloud pairs.
    const transverse = Math.sqrt(Math.max(0, base * base - dot(d, a.r.slice(6)) ** 2));
    const angle = 2 * Math.atan(transverse / (2 * depth));
    const score =
      Math.log(overlap) -
      6 * Math.abs(ratio - 0.19) -
      (partners > 2 ? 1.5 * Math.max(0, 1 - angle / (Math.PI / 30)) : 0);
    candidates[i].push({ score, tracks, other: j });
    candidates[j].push({ score, tracks, other: i });
  }
  const selected = new Map<string, [number, number]>();
  for (const [i, links] of candidates.entries()) {
    for (const { other: j } of links.sort((a, b) => b.score - a.score || b.tracks - a.tracks).slice(0, partners)) {
      const a = Math.min(i, j),
        b = Math.max(i, j);
      selected.set(a + '-' + b, [a, b]);
    }
  }
  return selected;
}

// SPEC 116 T029: each photo decoded once across the pair lanes, not once per pair. take() gives a
// pair its own copy of each photo another lane decoded, waiting while one decodes it, or null:
// decode it and put() it. A photo is kept while undispatched pairs need it, at most room photos.
export function sharedPhotos(pairs: [number, number][], room: number) {
  const left = new Map<number, number>();
  for (const pair of pairs) for (const v of pair) left.set(v, (left.get(v) ?? 0) + 1);
  const kept = new Map<number, Uint8ClampedArray>(),
    decoding = new Map<number, { promise: Promise<Uint8ClampedArray>; done: (p: Uint8ClampedArray) => void }>();
  return {
    kept,
    async take(...views: number[]) {
      // Wait before reserving anything: a lane never waits while others wait for its photo.
      const waited = new Map<number, Uint8ClampedArray>();
      for (const v of views) {
        const pending = decoding.get(v)?.promise;
        if (pending) waited.set(v, await pending);
      }
      return views.map((v) => {
        left.set(v, left.get(v)! - 1);
        const pixels = kept.get(v) ?? waited.get(v);
        if (!left.get(v)) kept.delete(v);
        if (pixels) return pixels.slice();
        if (!decoding.has(v)) {
          let done!: (p: Uint8ClampedArray) => void;
          decoding.set(v, { promise: new Promise((r) => (done = r)), done });
        }
        return null;
      });
    },
    put(v: number, pixels: Uint8ClampedArray) {
      if (left.get(v)! > 0 && kept.size < room) kept.set(v, pixels);
      decoding.get(v)?.done(pixels);
      decoding.delete(v);
    },
  };
}

export async function measure(
  model: Model,
  photos: Photo[],
  signal: AbortSignal,
  notify: (p: Progress) => void,
  cam: Camera,
) {
  signal.throwIfAborted();
  // The SIFT matcher and the depth kernel have different device requirements.
  let useGPU = model.summary.config.acceleration.matching === 'WebGPU';
  if (!useGPU && model.summary.config.gpuRequested) {
    try {
      useGPU = !!(await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }));
    } catch {
      useGPU = false;
    }
    signal.throwIfAborted();
  }
  const input: Input = {
    views: model.geo.views.map((v) => ({
      index: v.index,
      center: v.center,
      r: v.r.to1DArray(),
      file: photos[v.index].file,
      lens: model.summary.config.sensorLenses?.[v.index] ?? model.summary.config.lens,
    })),
    cam,
    points: model.points.filter((_, i) => i % Math.ceil(model.points.length / 25000) === 0),
    mapped: !!model.geo.fit.epsg,
    memory: model.summary.config.memoryMiB,
    threads: model.summary.config.threads,
    useGPU,
    strip: model.strip,
    pairs: model.pairs,
  };
  return dispatch<Dense>(input, signal, notify);
}

export type TerrainInput = { elevations: Float32Array; base: NonNullable<Dense['grid']>; factor: number };
export function terrain(input: TerrainInput, signal: AbortSignal) {
  return dispatch<{ z: Float32Array; ground: Float32Array; before: number }>(input, signal);
}

function dispatch<T>(input: Input | TerrainInput, signal: AbortSignal, notify?: (p: Progress) => void) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./dense.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<T>((resolve, reject) => {
    function close() {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function abort() {
      close();
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.progress) return notify?.(data.progress);
      close();
      if (data.error) reject(Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = () => {
      close();
      reject(
        Error(
          'elevations' in input
            ? 'Không tạo được DEM. Hãy thử ô lớn hơn.'
            : 'Không dựng được điểm dày. Thử chế độ Tiết kiệm và kiểm tra RAM.',
        ),
      );
    };
    worker.postMessage(input);
  });
}
