import {reserve} from '../perf';
import * as T from 'three';
import type { XYZ } from '../gis/pointCloud';
import type { Layer, Source } from './engine';
import { sceneCatalog as catalog } from '../gis/displayCrs';
export async function streamable(f: File) {
  if (f.size > 4 * 1024 ** 3) throw Error('Tệp vượt 4 GiB.');
  if (/\.la[sz]$/i.test(f.name)) return f.size > 32 * 1024 ** 2 || /\.laz$/i.test(f.name);
  if (/\.stl$/i.test(f.name) && f.size >= 8 * 1024 ** 2) return true;
  if (!/\.ply$/i.test(f.name) || f.size < 8 * 1024 ** 2) return false;
  const head = (await f.slice(0, 65536).text()).split('end_header')[0];
  return /format binary_little_endian/.test(head) && !/element face [1-9]/.test(head);
}
const lut = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
function geometry(data: Float32Array) {
  const rgb = new Uint32Array(data.buffer),
    xyz = new Float32Array((data.length / 4) * 3),
    colors = new Float32Array(xyz.length);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    xyz[j] = data[i];
    xyz[j + 1] = data[i + 1];
    xyz[j + 2] = data[i + 2];
    const c = rgb[i + 3];
    colors[j] = lut[c & 255];
    colors[j + 1] = lut[(c >> 8) & 255];
    colors[j + 2] = lut[(c >> 16) & 255];
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(xyz, 3));
  g.setAttribute('color', new T.BufferAttribute(colors, 3));
  return g;
}
export function stream(
  src: Source,
  anchor: XYZ | undefined,
  crs: number | undefined,
  signal: AbortSignal,
  draw: () => void,
) {
  return new Promise<{ layer: Layer; origin: XYZ }>((resolve, reject) => {
    const key = 'ov3d-cache-' + crypto.randomUUID();
    // The lock lives as long as the worker. Only sweep abandoned derived caches.
    let unlock = () => {};
    const held = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    if (/\.laz$/i.test(src.files[0].name))
      void navigator.locks
        .request(key, async () => {
          const dir = await navigator.storage.getDirectory();
          const keys = (dir as unknown as { keys(): AsyncIterable<string> }).keys();
          for await (const name of keys) {
            if (name !== key && /^ov3d-cache-[a-f0-9-]{36}$/.test(name)) {
              await navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
                if (lock) await dir.removeEntry(name).catch(() => {});
              });
            }
          }
          await held;
          await dir.removeEntry(key).catch(() => {});
        })
        .catch(() => {});
    const worker = new Worker(new URL('./stream.worker.ts', import.meta.url), { type: 'module' });
    const budget=reserve('3d',2,1);
    const mesh = /[.]stl$/i.test(src.files[0].name);
    const root = new T.Group(),
      mat = mesh
        ? new T.MeshStandardMaterial({ side: T.DoubleSide, vertexColors: true })
        : new T.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true });
    const info = { ready: false, detail: 0, read: 0, revision: 0, visible: 0, percent: 0, error: '', cache: 0 };
    root.userData.stats = info;
    function render(g: T.BufferGeometry) {
      if (mat instanceof T.MeshStandardMaterial) {
        g.computeVertexNormals();
        return new T.Mesh(g, mat);
      }
      return new T.Points(g, mat);
    }
    let base: T.Points | T.Mesh | undefined,
      extra: T.Points | T.Mesh | undefined,
      timer: number | undefined,
      revision = 0,
      last = '',
      size = 0,
      closed = false;
    function clear() {
      if (extra) {
        extra.geometry.dispose();
        root.remove(extra);
        extra = undefined;
      }
      if (base) base.visible = true;
      info.detail = 0;
      info.read = 0;
      info.visible = 0;
    }
    function cleanup() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cleanup);
      budget.release();worker.terminate();
      unlock();
      clear();
      base?.geometry.dispose();
      mat.dispose();
      reject(Error('Đã hủy'));
    }
    signal.addEventListener('abort', cleanup, { once: true });
    root.userData.update = (camera: T.PerspectiveCamera) => {
      if (!info.ready || closed) return;
      const key = root.visible ? camera.matrixWorld.elements.join() + camera.aspect : 'hidden';
      if (key === last) return;
      last = key;
      clearTimeout(timer);
      clear();
      worker.postMessage({ kind: 'cancel', revision: ++revision });
      if (!root.visible || !base || camera.position.distanceTo(base.geometry.boundingSphere!.center) > size * 0.82)
        return;
      const frustum = new T.Frustum().setFromProjectionMatrix(
        new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
        camera.coordinateSystem,
      );
      const planes = frustum.planes.map((p) => [...p.normal.toArray(), p.constant]);
      timer = window.setTimeout(() => worker.postMessage({ kind: 'query', planes, revision }), 120);
    };
    worker.onerror = (e) => {
      info.error = e.message || 'Lỗi Worker';
      reject(Error(info.error));
      if (!base) cleanup();
      draw();
    };
    worker.onmessage = ({ data: d }) => {
      if (d.kind === 'closed') {
        budget.release();worker.terminate();
        return;
      }
      if (closed) return;
      if (d.kind === 'error') {
        info.error = d.message;
        reject(Error(d.message));
        if (!base) cleanup();
        draw();
        return;
      }
      if (d.kind === 'preview') {
        if ((crs !== undefined && crs !== d.crs) || (d.crs && !catalog.some((c) => c.code === d.crs))) {
          reject(Error('Kiểm tra hệ tọa độ nguồn EPSG:' + d.crs));
          cleanup();
          return;
        }
        const g = geometry(d.points);
        g.computeBoundingSphere();
        size = g.boundingSphere!.radius * 2;
        base = render(g);
        root.add(base);
        resolve({
          layer: { ...src, epsg: d.crs, root, count: d.points.length / 4, total: d.n, cleanup },
          origin: d.anchor,
        });
      } else if (d.kind === 'progress') info.percent = d.percent;
      else if (d.kind === 'ready') {
        info.ready = true;
        info.cache = d.bytes;
        info.percent = 100;
        if (base) {
          base.geometry.dispose();
          base.geometry = geometry(d.uniform);
          if (mesh) base.geometry.computeVertexNormals();
          base.geometry.computeBoundingSphere();
          size = base.geometry.boundingSphere!.radius * 2;
        }
      } else if (d.kind === 'detail' && revision === d.revision) {
        clear();
        if (d.n && base) {
          base.visible = false;
          extra = render(geometry(d.points));
          root.add(extra);
        }
        Object.assign(info, { revision, detail: d.points.length / 4, read: d.read, visible: d.n, cache: d.cache });
      }
      draw();
    };
    worker.postMessage({ file: src.files[0], anchor, code: src.epsg, key,threads:budget.threads,gpu:true });
  });
}
