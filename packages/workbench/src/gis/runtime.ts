import type { XY } from "./mapGeometry";
type Core = {
  check(kind: number, i: number, x: number, y: number): number;
  memory: WebAssembly.Memory;
  input(n: number): number;
  data(): number;
  run(op: number, i: number, x: number, y: number): number;
  query(x: number, y: number, u: number, v: number): number;
  hits(): number;
};
let compiled: Promise<WebAssembly.Module> | undefined;
export async function openRuntime() {
  try {
    compiled ??= fetch(new URL("./runtime.wasm", import.meta.url)).then(
      async (r) => WebAssembly.compile(await r.arrayBuffer()),
    );
    return new DraftRuntime(
      (await WebAssembly.instantiate(await compiled))
        .exports as unknown as Core,
    );
  } catch {
    compiled = undefined;
    return undefined;
  }
}
export class DraftRuntime {
  k: Core;
  current?: XY[];
  constructor(k: Core) {
    this.k = k;
  }
  load(p: XY[], mode = 0) {
    this.current = undefined;
    if (p.length > 65536) return false;
    const addr = this.k.input(p.length);
    const buf = new Float64Array(this.k.memory.buffer, addr, p.length * 2);
    for (let i = 0; i < p.length; i++) {
      buf[i * 2] = p[i][0];
      buf[i * 2 + 1] = p[i][1];
    }
    if (this.k.run(mode, p.length, 0, 0) !== p.length) return false;
    this.current = p;
    return true;
  }
  commit(before: XY[], next: XY[], delta?: { op: number; i: number; p: XY }) {
    if (this.current !== before && !this.load(before)) return;
    if (!delta) {
      this.load(next, 4);
      return;
    }
    const { op, i, p } = delta;
    if (this.k.run(op, i, p[0], p[1]) !== next.length) {
      this.current = undefined;
      return;
    }
    this.current = next;
  }
  history(dir: 5 | 6, fallback: XY[]) {
    if (!this.current || this.k.run(dir, 0, 0, 0) !== fallback.length) {
      this.load(fallback);
      return fallback;
    }
    const addr = this.k.data(),
      a = new Float64Array(this.k.memory.buffer, addr, fallback.length * 2);
    const p: XY[] = [];
    for (let i = 0; i < fallback.length; i++) p.push([a[i * 2], a[i * 2 + 1]]);
    this.current = p;
    return p;
  }
  finish(
    kind: string,
    path: XY[],
    before: XY[] | undefined,
    delta?: { op: number; i: number; p: XY },
  ) {
    const preview = path !== this.current;
    if (
      !this.current ||
      (preview && (!before || before !== this.current || delta?.op !== 2))
    )
      return undefined;
    const n = this.k.check(
      kind === "Point" ? 1 : kind === "LineString" ? 2 : 3,
      preview ? delta!.i : 65536,
      delta?.p[0] ?? 0,
      delta?.p[1] ?? 0,
    );
    if (!n) return null;
    return {
      type: kind,
      coordinates:
        kind === "Polygon"
          ? [n === path.length ? path : [...path, path[0]]]
          : kind === "Point"
            ? path[0]
            : path,
    };
  }
  candidates(p: XY[], lo: XY, hi: XY) {
    if (this.current !== p) return;
    const n = this.k.query(lo[0], lo[1], hi[0], hi[1]);
    return new Uint32Array(this.k.memory.buffer, this.k.hits(), n);
  }
}
