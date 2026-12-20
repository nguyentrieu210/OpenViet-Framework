import * as T from 'three';
import type { Source, Layer } from './engine';
import type { XYZ } from '../gis/pointCloud';
type Spec = {
  boundingVolume?: { sphere?: number[]; box?: number[] };
  transform?: number[];
  geometricError?: number;
  refine?: string;
  content?: { uri?: string; url?: string };
  children?: Spec[];
};
type Tile = {
  bounds: T.Sphere;
  world: T.Matrix4;
  error: number;
  add: boolean;
  file?: File;
  children: Tile[];
  object?: T.Group;
  weight: number;
  age: number;
};
export async function tiles(
  src: Source,
  anchor: XYZ | undefined,
  crs: number | undefined,
  signal: AbortSignal,
  draw: () => void,
  load: (f: File[], urls: string[], draw: () => void) => Promise<T.Group>,
  release: (o: T.Object3D) => void,
) {
  if ((crs !== undefined && src.epsg !== crs) || [4326, 3857].includes(src.epsg))
    throw Error('Tileset cần cùng hệ phẳng với cảnh.');
  const files = new Map<string, File>();
  for (const f of src.files.slice(1)) {
    if (files.has(f.name)) throw Error('Tên ô trùng: ' + f.name);
    files.set(f.name, f);
  }
  if (src.files[0].size > 8 * 1024 ** 2) throw Error('Chỉ mục vượt 8 MiB');
  const json = JSON.parse(await src.files[0].text());
  const root = new T.Group(),
    all: Tile[] = [],
    cache = new Set<Tile>();
  function parse(s: Spec, parent: T.Matrix4, inherited: boolean, depth: number): Tile {
    if (!s || depth > 32 || all.length >= 4096) throw Error('Cấu trúc tileset vượt giới hạn');
    const world = parent.clone();
    if (s.transform) {
      if (s.transform.length !== 16 || !s.transform.every(Number.isFinite)) throw Error('Ma trận ô lỗi');
      world.multiply(new T.Matrix4().fromArray(s.transform));
    }
    const v = s.boundingVolume,
      b = v?.sphere || v?.box;
    if (!b || b.length !== (v?.sphere ? 4 : 12) || !b.every(Number.isFinite))
      throw Error('Cần boundingVolume sphere hoặc box');
    const radius = b.length === 4 ? b[3] : Math.hypot(...b.slice(3));
    if (!(radius > 0)) throw Error('Khối bao trống');
    const uri = s.content?.uri ?? s.content?.url;
    const file = uri ? files.get(decodeURIComponent(uri.split('/').pop()!)) : undefined;
    if (s.content && (!uri || /:|^\/|\.\.\//.test(uri) || !file || !/[.]glb$/i.test(file.name)))
      throw Error('Chọn kèm GLB cục bộ: ' + uri);
    const tile: Tile = {
      file,
      bounds: new T.Sphere(new T.Vector3().fromArray(b), radius).applyMatrix4(world),
      world,
      error: (s.geometricError ?? 0) * world.getMaxScaleOnAxis(),
      add: s.refine ? s.refine.toUpperCase() === 'ADD' : inherited,
      children: [],
      weight: 0,
      age: 0,
    };
    all.push(tile);
    tile.children = (s.children || []).map((c) => parse(c, world, tile.add, depth + 1));
    if (!tile.file && !tile.children.length) throw Error('Ô lá thiếu GLB');
    return tile;
  }
  const top = parse(json.root, new T.Matrix4(), false, 0);
  const origin: XYZ = anchor ?? top.bounds.center.toArray();
  const offset = new T.Vector3(...origin);
  for (const t of all) {
    t.bounds.center.sub(offset);
    t.world.premultiply(new T.Matrix4().makeTranslation(-offset.x, -offset.y, -offset.z));
  }
  root.userData.bounds = top.bounds;
  const info = { tiles: 0, ready: false, error: '', cache: 0 };
  root.userData.stats = info;
  let closed = false,
    clock = 0,
    busy = false,
    bytes = 0;
  const failed = new Set<Tile>(),
    budget = 256 * 1024 ** 2;
  function drop(t: Tile) {
    if (!t.object) return;
    root.remove(t.object);
    release(t.object);
    t.object = undefined;
    bytes -= t.weight;
    cache.delete(t);
  }
  function cleanup() {
    closed = true;
    for (const t of cache) drop(t);
  }
  async function get(t: Tile) {
    const urls: string[] = [];
    try {
      const o = await load([t.file!], urls, draw);
      if (closed || signal.aborted) {
        release(o);
        throw Error('Đã hủy');
      }
      o.applyMatrix4(t.world);
      t.object = o;
      t.age = clock;
      t.weight = t.file!.size;
      let geometry = 0;
      o.traverse((c) => {
        if (c instanceof T.Mesh || c instanceof T.Points) {
          for (const a of Object.values(c.geometry.attributes) as T.BufferAttribute[])
            geometry += a.array.byteLength;
          for (const m of [c.material].flat())
            for (const tex of Object.values(m))
              if (tex instanceof T.Texture) geometry += (tex.image?.width || 0) * (tex.image?.height || 0) * 4;
        }
      });
      t.weight = Math.max(geometry, t.weight);
      if (bytes + t.weight > budget) {
        release(o);
        t.object = undefined;
        throw Error('Vượt ngân sách ô, giữ cấp trước');
      }
      bytes += t.weight;
      cache.add(t);
      root.add(o);
      o.visible = false;
    } finally {
      urls.forEach((u) => URL.revokeObjectURL(u));
    }
  }
  const first = all.find((t) => t.file)!;
  await get(first);
  first.object!.visible = true;
  info.ready = true;
  root.userData.update = (camera: T.PerspectiveCamera, height: number) => {
    if (closed || !root.visible) return;
    clock++;
    const frustum = new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      camera.coordinateSystem,
    );
    const want = new Set<Tile>(),
      visible = new Set<Tile>();
    let cost = 0;
    function visit(t: Tile): boolean {
      if (!frustum.intersectsSphere(t.bounds)) return true;
      const d = Math.max(0.01, t.bounds.distanceToPoint(camera.position));
      const split =
        t.children.length &&
        (!t.file || (t.error * height) / (2 * d * Math.tan((camera.fov * Math.PI) / 360)) > 12);
      if (t.file && !failed.has(t) && cost + t.file.size <= budget) {
        want.add(t);
        cost += t.file.size;
      }
      if (split) {
        let complete = true;
        for (const c of t.children) if (!visit(c)) complete = false;
        if (complete && !t.add) return true;
        if (!t.file) return complete;
      }
      if (t.object) {
        visible.add(t);
        return true;
      }
      return false;
    }
    visit(top);
    for (const t of cache) {
      t.object!.visible = visible.has(t);
      if (want.has(t)) t.age = clock;
      if (t.object!.visible)
        t.object!.traverse((c) => {
          if (c instanceof T.Mesh || c instanceof T.Points)
            for (const m of [c.material].flat()) {
              m.userData.original ??= [m.opacity, m.transparent];
              m.opacity = m.userData.original[0] * (root.userData.alpha ?? src.opacity);
              m.transparent = m.userData.original[1] || m.opacity < 1;
              if ('wireframe' in m) m.wireframe = !!root.userData.wire;
            }
        });
    }
    info.tiles = visible.size;
    info.cache = bytes;
    const next = [...want].find((t) => !t.object);
    if (!next || busy) return;
    for (const t of [...cache].sort((a, b) => a.age - b.age)) {
      if (bytes + next.file!.size <= budget) break;
      if (!want.has(t)) drop(t);
    }
    if (bytes + next.file!.size > budget) return;
    busy = true;
    void get(next)
      .catch((e) => {
        failed.add(next);
        info.error = String(e);
      })
      .finally(() => {
        busy = false;
        if (!closed) draw();
      });
  };
  let count = 0;
  first.object!.traverse((c) => {
    if (c instanceof T.Mesh || c instanceof T.Points) count += c.geometry.attributes.position.count;
  });
  const layer: Layer = { ...src, root, count, total: count, cleanup };
  return { layer, origin };
}
