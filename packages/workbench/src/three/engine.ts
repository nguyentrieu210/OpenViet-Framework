import { tiles } from './tiles';
import { stream, streamable } from './stream';
import * as T from 'three';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { local, type XYZ } from '../gis/pointCloud';
import { sceneCatalog as catalog } from '../gis/displayCrs';
import type { Dem } from './analysis';
export type Source = { files: File[]; epsg: number; id: string; visible: boolean; opacity: number };
export type Layer = Source & { root: T.Group; grid?: Dem; count: number; total: number; cleanup: () => void };
type Data = {
  grid?: Dem;
  epsg?: number;
  points?: Float64Array;
  colors?: Float32Array;
  index?: Uint32Array;
  mesh?: boolean;
  total?: number;
  error?: string;
};
function decode(f: File, signal: AbortSignal) {
  return new Promise<Data>((resolve, reject) => {
    const w = new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      w.terminate();
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      stop();
      reject(Error('Đã hủy'));
    };
    signal.addEventListener('abort', abort, { once: true });
    w.onmessage = ({ data }) => {
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    w.onerror = () => {
      stop();
      reject(Error('Lỗi bộ đọc 3D'));
    };
    w.postMessage(f);
  });
}
export function release(root: T.Object3D) {
  root.traverse((o) => {
    if (!(o instanceof T.Mesh || o instanceof T.Points || o instanceof T.Line)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat()) {
      for (const t of Object.values(m)) if (t instanceof T.Texture) t.dispose();
      m.dispose();
    }
  });
}
const leaf = (s: string) => decodeURIComponent(s.replaceAll('\\', '/').split('/').pop()!);
async function model(files: File[], urls: string[], redraw: () => void) {
  const f = files[0],
    manager = new T.LoadingManager(redraw);
  if (files.reduce((s, f) => s + f.size, 0) > 256 * 1024 ** 2) throw Error('Mô hình kèm vật liệu tối đa 256 MiB.');
  // Resolve every child against the user's selection, never the application origin.
  manager.setURLModifier((url) => {
    if (
      /^data:(image\/(png|jpeg|webp)|application\/(octet-stream|gltf-buffer));base64,/i.test(url) ||
      url.startsWith('blob:' + location.origin + '/')
    )
      return url;
    if (/^[a-z]+:|^\/\//i.test(url)) throw Error('Không tải tài nguyên mạng.');
    const part = files.find((p) => p.name === leaf(url));
    if (!part) throw Error('Thiếu ' + leaf(url));
    const value = URL.createObjectURL(part);
    urls.push(value);
    return value;
  });
  if (/\.obj$/i.test(f.name)) {
    const loader = new OBJLoader(manager),
      mtl = files.find((p) => /\.mtl$/i.test(p.name));
    if (mtl) loader.setMaterials(new MTLLoader(manager).parse(await mtl.text(), ''));
    return loader.parse(await f.text());
  }
  if (/\.fbx$/i.test(f.name)) return new FBXLoader(manager).parse(await f.arrayBuffer(), '');
  const loader = new GLTFLoader(manager);
  // Use image elements for embedded textures under img-src blob:.
  loader.register((parser) => {
    parser.textureLoader = new T.TextureLoader(manager);
    return { name: 'OV_local_images' };
  });
  // Supply binary buffers directly so glTF does not need fetch(data:...) or fetch(blob:...).
  if (/\.gltf$/i.test(f.name)) {
    const json = JSON.parse(await f.text());
    if (!Array.isArray(json.buffers) || json.buffers.length > 128) throw Error('glTF không hợp lệ');
    const buffers: ArrayBuffer[] = [];
    let size = 0;
    for (const b of json.buffers) {
      if (typeof b.uri !== 'string') throw Error('Thiếu nguồn buffer');
      const part = files.find((p) => p.name === leaf(b.uri));
      const raw = /^data:application\/(octet-stream|gltf-buffer);base64,/.test(b.uri)
        ? Uint8Array.from(atob(b.uri.split(',')[1]), (c) => c.charCodeAt(0)).buffer
        : await part?.arrayBuffer();
      if (!raw || raw.byteLength < b.byteLength) throw Error('Thiếu buffer glTF');
      size += raw.byteLength;
      if (size > 256 * 1024 ** 2) throw Error('glTF vượt giới hạn');
      b.offset = buffers.reduce((sum, p) => sum + Math.ceil(p.byteLength / 4) * 4, 0);
      buffers.push(raw);
    }
    for (const v of json.bufferViews || []) {
      v.byteOffset = (v.byteOffset || 0) + json.buffers[v.buffer].offset;
      v.buffer = 0;
    }
    const n = buffers.reduce((sum, p) => sum + Math.ceil(p.byteLength / 4) * 4, 0);
    json.buffers = [{ byteLength: n }];
    const meta = new TextEncoder().encode(JSON.stringify(json)),
      length = Math.ceil(meta.length / 4) * 4;
    const bytes = new Uint8Array(28 + length + n),
      view = new DataView(bytes.buffer);
    [0x46546c67, 2, bytes.length, length, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true));
    bytes.fill(32, 20, 20 + length);
    bytes.set(meta, 20);
    view.setUint32(20 + length, n, true);
    view.setUint32(24 + length, 0x004e4942, true);
    let at = 28 + length;
    for (const b of buffers) {
      bytes.set(new Uint8Array(b), at);
      at += Math.ceil(b.byteLength / 4) * 4;
    }
    return (await loader.parseAsync(bytes.buffer, '')).scene.rotateX(Math.PI / 2);
  }
  const gltf = await loader.parseAsync(await f.arrayBuffer(), '');
  const group = new T.Group();
  group.rotation.x = Math.PI / 2;
  group.add(gltf.scene);
  return group;
}
// Partition by octant and bound the draw range in distant leaves.
function octants(root: T.Group, xyz: Float32Array, colors?: Float32Array) {
  const material = new T.PointsMaterial({
    size: 2,
    sizeAttenuation: false,
    vertexColors: !!colors,
    color: colors ? 0xffffff : 0x5bd8ca,
  });
  if (xyz.length <= 300000) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(xyz, 3));
    if (colors) g.setAttribute('color', new T.BufferAttribute(colors, 3));
    root.add(new T.Points(g, material));
    return;
  }
  function split(ids: number[], depth: number) {
    if (ids.length > 16000 && depth < 6) {
      const box = new T.Box3(),
        p = new T.Vector3();
      for (const i of ids) box.expandByPoint(p.fromArray(xyz, i * 3));
      const mid = box.getCenter(p),
        buckets = Array.from({ length: 8 }, () => [] as number[]);
      for (const i of ids)
        buckets[+(xyz[i * 3] > mid.x) + 2 * +(xyz[i * 3 + 1] > mid.y) + 4 * +(xyz[i * 3 + 2] > mid.z)].push(i);
      for (const b of buckets) if (b.length) split(b, depth + 1);
      return;
    }
    // A prefix of scan-order points loses entire rows. Shuffle once for nested LOD.
    let seed = 173;
    for (let i = ids.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const k = Math.floor(((i + 1) * seed) / 4294967296);
      [ids[i], ids[k]] = [ids[k], ids[i]];
    }
    const g = new T.BufferGeometry();
    for (const [name, data] of [
      ['position', xyz],
      ['color', colors],
    ] as const)
      if (data) {
        const a = new Float32Array(ids.length * 3);
        ids.forEach((id, k) => a.set(data.subarray(id * 3, id * 3 + 3), k * 3));
        g.setAttribute(name, new T.BufferAttribute(a, 3));
      }
    g.computeBoundingSphere();
    const points = new T.Points(g, material);
    points.userData.lod = true;
    root.add(points);
  }
  split(
    Array.from({ length: xyz.length / 3 }, (_, i) => i),
    0,
  );
}
function terrain(g: Dem, origin: XYZ) {
  const stride = Math.max(1, Math.ceil(Math.sqrt((g.width * g.height) / 320000)));
  const xyz: number[] = [],
    tri: number[] = [],
    colors: number[] = [],
    cols = Math.ceil(g.width / stride);
  let lo = Infinity,
    hi = -Infinity;
  for (const v of g.z)
    if (Number.isFinite(v)) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  if (!Number.isFinite(lo)) throw Error('DEM trống');
  const valid: boolean[] = [];
  for (let j = 0; j < g.height; j += stride)
    for (let i = 0; i < g.width; i += stride) {
      const h = g.z[j * g.width + i],
        a = valid.length,
        b = a - cols;
      valid.push(Number.isFinite(h));
      const z = valid[a] ? h : lo;
      xyz.push(g.x + (i + 0.5) * g.gsd - origin[0], g.y - (j + 0.5) * g.gsd - origin[1], z - origin[2]);
      colors.push(...new T.Color().setHSL(0.52 - (0.44 * (z - lo)) / (hi - lo || 1), 0.58, 0.51).toArray());
      if (i && j && valid[a] && valid[b] && valid[a - 1] && valid[b - 1]) tri.push(b - 1, a - 1, a, b - 1, a, b);
    }
  if (!tri.length) throw Error('Không đủ ô DEM hợp lệ');
  return { points: xyz, index: tri, colors, mesh: true };
}
export async function load(
  src: Source,
  anchor: XYZ | undefined,
  crs: number | undefined,
  signal: AbortSignal,
  redraw: () => void,
) {
  const file = src.files[0],
    urls: string[] = [],
    root = new T.Group();
  if (/^tileset[.]json$/i.test(file.name)) return tiles(src, anchor, crs, signal, redraw, model, release);
  if (await streamable(file)) return stream(src, anchor, crs, signal, redraw);
  let grid: Dem | undefined,
    count = 0,
    total = 0,
    epsg = src.epsg,
    origin = anchor;
  const cleanup = () => {
    release(root);
    urls.forEach((v) => URL.revokeObjectURL(v));
  };
  try {
    if (/\.(obj|fbx|glb|gltf)$/i.test(file.name)) {
      if (epsg === 4326 || epsg === 3857) throw Error('Lưới cần tọa độ phẳng.');
      const group = await model(src.files, urls, redraw);
      origin ??= new T.Box3().setFromObject(group).getCenter(new T.Vector3()).toArray();
      root.position.fromArray(origin).negate();
      root.add(group);
    } else {
      let d: Data;
      if (
        /\.ply$/i.test(file.name) &&
        file.size <= 2 * 1024 ** 2 &&
        !epsg &&
        /^ply\r?\nformat binary_little_endian 1.0\r?\nelement vertex \d+\r?\nproperty float x\r?\nproperty float y\r?\nproperty float z\r?\nend_header/.test(
          await file.slice(0, 200).text(),
        )
      ) {
        const geom = new PLYLoader().parse(await file.arrayBuffer());
        d = { points: Float64Array.from(geom.attributes.position.array) };
        geom.dispose();
      } else d = await decode(file, signal);
      if (d.epsg && d.epsg !== 32767) {
        if (epsg && epsg !== d.epsg) throw Error('EPSG không khớp tệp.');
        epsg = d.epsg;
      }

      if (epsg && !catalog.some((c) => c.code === epsg)) throw Error('Chưa hỗ trợ EPSG:' + epsg);
      grid = d.grid;
      if (grid) {
        if (!epsg || epsg === 4326 || epsg === 3857) throw Error('DEM cần hệ chiếu mét VN-2000 hoặc UTM.');
        origin ??= [grid.x, grid.y, 0];
      } else {
        if (!d.points?.length) throw Error('Không có điểm');
        origin ??= [d.points[0], d.points[1], d.points[2]];
      }
      const data = grid ? terrain(grid, origin) : d;
      const p = data.points!,
        xyz = new Float32Array(p.length);
      const to = local(epsg, origin);
      for (let i = 0; i < p.length; i += 3)
        xyz.set(grid ? [p[i], p[i + 1], p[i + 2]] : to([p[i], p[i + 1], p[i + 2]]), i);
      if (!xyz.every(Number.isFinite)) throw Error('Tọa độ không hợp lệ.');
      if (data.mesh) {
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.BufferAttribute(xyz, 3));
        if (data.colors) g.setAttribute('color', new T.Float32BufferAttribute(data.colors, 3));
        if (data.index) g.setIndex(Array.from(data.index));
        g.computeVertexNormals();
        root.add(
          new T.Mesh(
            g,
            new T.MeshStandardMaterial({
              side: T.DoubleSide,
              vertexColors: !!data.colors,
              color: data.colors ? 0xffffff : 0x66c6bf,
            }),
          ),
        );
      } else octants(root, xyz, d.colors);
      total = d.total || 0;
    }
    if (crs !== undefined && crs !== epsg) throw Error('Cần cùng hệ tọa độ với cảnh đang mở.');
    root.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.Points) count += o.geometry.attributes.position.count;
    });
    if (!count || !Number.isFinite(new T.Box3().setFromObject(root).getSize(new T.Vector3()).length()))
      throw Error('Mô hình không hợp lệ');
    const layer: Layer = { ...src, epsg, root, grid, count, total: total || count, cleanup };
    return { layer, origin };
  } catch (e) {
    cleanup();
    throw e;
  }
}
export async function engine(host: HTMLElement) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.01, 1e6);
  camera.up.set(0, 0, 1);
  camera.position.set(5, -7, 6);
  scene.background = new T.Color(0x102131);
  const sun = new T.DirectionalLight(0xfff6e1, 2.1);
  sun.position.set(3, -5, 8);
  scene.add(sun, new T.HemisphereLight(0xffffff, 0x91aacf, 1.5));
  async function create() {
    if ('gpu' in navigator && (await navigator.gpu?.requestAdapter?.().catch(() => null)))
      try {
        const { WebGPURenderer } = await import('three/webgpu');
        const r = new WebGPURenderer({ antialias: false });
        await r.init();
        return r;
      } catch {
        /* browser without a usable adapter */
      }
    return new T.WebGLRenderer({ antialias: false });
  }
  const r = await create();
  r.setPixelRatio(Math.min(2, devicePixelRatio));
  host.append(r.domElement);
  const controls = new OrbitControls(camera, r.domElement);
  let frame = 0;
  const draw = () => {
    if (!frame) frame = requestAnimationFrame(paint);
  };
  const paint = () => {
    frame = 0;
    if (!host.clientWidth || !host.clientHeight) return;
    camera.updateMatrixWorld();
    let stats;
    for (const o of scene.children) {
      o.userData.update?.(camera, host.clientHeight);
      if (o.visible && o.userData.stats) stats = o.userData.stats;
    }
    const text = stats ? JSON.stringify(stats) : '';
    if (r.domElement.dataset.stream !== text) {
      r.domElement.dataset.stream = text;
      const label = host.parentElement?.querySelector('[data-stream-status]');
      if (label)
        label.textContent = !stats
          ? ''
          : stats.error
            ? 'Chỉ có tổng quan · ' + stats.error
            : stats.tiles !== undefined
              ? '3D Tiles · ' + stats.tiles + ' ô hiện'
              : !stats.ready
                ? 'Đang lập chỉ mục ' + stats.percent + '%'
                : stats.detail
                  ? stats.detail.toLocaleString('vi') +
                    ' / ' +
                    stats.visible.toLocaleString('vi') +
                    ' điểm vùng nhìn'
                  : 'Sẵn sàng · Phóng gần để tải chi tiết';
    }
    scene.traverseVisible((o) => {
      if (o instanceof T.Points && o.userData.lod) {
        const g = o.geometry,
          s = g.boundingSphere!,
          d = camera.position.distanceTo(s.center);
        g.setDrawRange(
          0,
          Math.ceil(g.attributes.position.count * (d > 20 * s.radius ? 0.125 : d > 9 * s.radius ? 0.5 : 1)),
        );
      }
    });
    r.render(scene, camera);
  };
  controls.addEventListener('change', draw);
  const resize = new ResizeObserver(() => {
    if (!host.clientHeight || !host.clientWidth) return;
    r.setSize(host.clientWidth, host.clientHeight);
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    draw();
  });
  resize.observe(host);
  function fit(objects: T.Object3D[], top = false) {
    const box = new T.Box3();
    objects.forEach((o) => {
      if (o.userData.bounds) box.union(o.userData.bounds.getBoundingBox(new T.Box3()));
      else box.expandByObject(o);
    });
    if (box.isEmpty()) return;
    const size = box.getSize(new T.Vector3()).length() || 1;
    box.getCenter(controls.target);
    camera.position
      .set(...((top ? [0, -0.0001, 1] : [1, -1.4, 1]) as XYZ))
      .setLength((size * 1.55) / Math.min(1, camera.aspect))
      .add(controls.target);
    camera.near = size / 1e5;
    camera.far = size * 100;
    camera.updateProjectionMatrix();
    controls.maxDistance = size * 40;
    controls.update();
    draw();
  }
  function pick(x: number, y: number, roots: T.Object3D[]) {
    const rect = r.domElement.getBoundingClientRect(),
      ray = new T.Raycaster();
    ray.params.Points.threshold = (4 * camera.position.distanceTo(controls.target)) / rect.height;
    ray.setFromCamera(
      new T.Vector2((2 * (x - rect.left)) / rect.width - 1, 1 - (2 * (y - rect.top)) / rect.height),
      camera,
    );
    const h = ray.intersectObjects(roots).find((hit) => {
      for (let o: T.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) return false;
      return true;
    });
    if (!h) return;
    return h.object instanceof T.Points
      ? h.object.localToWorld(new T.Vector3().fromBufferAttribute(h.object.geometry.attributes.position, h.index!))
      : h.point;
  }
  const backend = 'backend' in r && 'isWebGPUBackend' in r.backend ? 'WebGPU' : 'WebGL';
  return {
    scene,
    controls,
    camera,
    backend,
    draw,
    fit,
    pick,
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.dispose();
      release(scene);
      r.dispose();
      r.domElement.remove();
    },
  };
}
