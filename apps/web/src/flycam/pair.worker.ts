import { createComputer, type Computer } from './compute';
import { stereo, pixels, type Frame } from './stereo';
import type { Camera } from 'colmap-wasm';
// SPEC 116 FR-1165: one stereo pair at a time (decode, rectify, sweep, filter) beside the
// other lanes. Points go back in the order stereo() emits them.
export type Setup = {
  cam: Camera;
  points: number[][];
  strip: number;
  memory: number;
  threads: number;
  useGPU: boolean;
  // Height envelope of a referenced model.
  envelope?: [number, number];
};
let setup: Setup, computer: Computer;
const post = self.postMessage.bind(self) as (v: unknown, t?: Transferable[]) => void;
// SPEC 116 T029: photos another lane decoded come with the pair; one decoded here goes to the
// coordinator at once (a copy) for the pairs after it.
async function image(view: Frame, given: Uint8ClampedArray | null) {
  if (given) return given;
  const data = await pixels(view, setup.cam);
  post({ decoded: view.index, pixels: data });
  return data;
}
self.onmessage = async ({
  data,
}: MessageEvent<Setup | { a: Frame; b: Frame; pixels: (Uint8ClampedArray | null)[] }>) => {
  if ('cam' in data) {
    setup = data;
    computer = createComputer(data.threads, data.memory, data.useGPU);
    return;
  }
  try {
    let xyz = new Float64Array(3 << 16),
      rgb = new Uint8Array(3 << 16),
      n = 0;
    const [low, high] = setup.envelope ?? [-Infinity, Infinity];
    await stereo(
      computer,
      setup.cam,
      data.a,
      data.b,
      await image(data.a, data.pixels[0]),
      await image(data.b, data.pixels[1]),
      setup.points,
      setup.strip,
      (x, y, z, r, g, b) => {
        if (z < low || z > high) return;
        if (3 * n === xyz.length) {
          const wider = new Float64Array(2 * xyz.length),
            colors = new Uint8Array(2 * rgb.length);
          wider.set(xyz);
          colors.set(rgb);
          xyz = wider;
          rgb = colors;
        }
        xyz[3 * n] = x;
        xyz[3 * n + 1] = y;
        xyz[3 * n + 2] = z;
        rgb[3 * n] = r;
        rgb[3 * n + 1] = g;
        rgb[3 * n + 2] = b;
        n++;
      },
    );
    const points = xyz.slice(0, 3 * n),
      colors = rgb.slice(0, 3 * n);
    post({ points, colors, engines: [...computer.used] }, [points.buffer, colors.buffer]);
  } catch (e) {
    post({ error: e instanceof RangeError ? 'Thiếu bộ nhớ dựng điểm dày. Chọn Tiết kiệm rồi chạy lại.' : String(e) });
  }
};
