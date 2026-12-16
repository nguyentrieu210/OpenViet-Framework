import type { Camera } from 'colmap-wasm';
import type { Result } from './results';

export type Quality = {
  dense: 0 | 640 | 1800 | 3200;
  dem: 1 | 2 | 4;
  ortho: 0 | 1 | 2 | 4;
};
export const original: Quality = { dense: 0, dem: 1, ortho: 1 };
export const standard: Quality = { dense: 1800, dem: 1, ortho: 0 };

export function validQuality(q: Quality) {
  return (
    !!q &&
    [0, 640, 1800, 3200].includes(q.dense) &&
    [1, 2, 4].includes(q.dem) &&
    [0, 1, 2, 4].includes(q.ortho)
  );
}

export function changedParts(before: Quality, after: Quality) {
  if (before.dense !== after.dense) return ['pair:', 'dense', 'ortho:', 'result'];
  if (before.dem !== after.dem) return ['ortho:', 'result'];
  // Keep the unmodified DEM available while recomputing the projection.
  if (before.ortho !== after.ortho) return ['ortho:'];
  return [];
}

export function cameraFor(cam: Camera, side: number, originalSide?: number): Camera {
  if (!side) return cam;
  const edge = Math.max(cam.width, cam.height);
  const ratio = Math.min(side, originalSide ?? edge) / edge;
  if (ratio === 1) return cam;
  return {
    ...cam,
    width: Math.round(cam.width * ratio),
    height: Math.round(cam.height * ratio),
    cx: cam.cx * ratio,
    cy: cam.cy * ratio,
    focal: cam.focal * ratio,
  };
}

// Pixel coordinates refer to edges. Clamp at the outermost sample centres.
export function sampleColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  u: number,
  v: number,
  out: Uint8ClampedArray,
  offset: number,
) {
  const x = Math.min(width - 1, Math.max(0, u - 0.5));
  const y = Math.min(height - 1, Math.max(0, v - 0.5));
  const left = Math.floor(x),
    top = Math.floor(y);
  const dx = x - left,
    dy = y - top;
  const a = (top * width + left) * 4;
  const b = left + 1 < width ? a + 4 : a;
  const row = top + 1 < height ? width * 4 : 0;
  for (let c = 0; c < 3; c++) {
    const first = data[a + c] * (1 - dx) + data[b + c] * dx;
    const second = data[a + row + c] * (1 - dx) + data[b + row + c] * dx;
    out[offset + c] = first * (1 - dy) + second * dy;
  }
}

type Grid = NonNullable<Result['grid']>;
export function scaledGrid(grid: Grid, factor: number): Grid {
  return {
    ...grid,
    width: Math.ceil(grid.width / factor),
    height: Math.ceil(grid.height / factor),
    gsd: grid.gsd * factor,
  };
}

// Keep the north-west edge fixed and never include NoData in the mean.
export function elevations(src: Float32Array, grid: Grid, factor: number) {
  if (factor === 1) return src;
  const { width, height } = scaledGrid(grid, factor);
  const dst = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0,
        count = 0;
      for (let i = y * factor; i < Math.min((y + 1) * factor, grid.height); i++)
        for (let j = x * factor; j < Math.min((x + 1) * factor, grid.width); j++) {
          const value = src[i * grid.width + j];
          if (value !== -9999) {
            sum += value;
            count++;
          }
        }
      dst[y * width + x] = count ? sum / count : -9999;
    }
  return dst;
}
