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
  engines?: string[];
};

export function measure(
  model: Model,
  photos: Photo[],
  signal: AbortSignal,
  notify: (p: Progress) => void,
  cam: Camera,
) {
  signal.throwIfAborted();
  const input: Input = {
    views: model.geo.views.map((v) => ({
      index: v.index,
      center: v.center,
      r: v.r.to1DArray(),
      file: photos[v.index].file,
    })),
    cam,
    points: model.points.filter((_, i) => i % Math.ceil(model.points.length / 25000) === 0),
    mapped: !!model.geo.fit.epsg,
    memory: model.summary.config.memoryMiB,
    threads: model.summary.config.threads,
    useGPU: model.summary.config.acceleration.matching === 'WebGPU',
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
