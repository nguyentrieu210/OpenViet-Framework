import { useEffect, useRef, useState, type ReactNode } from 'react';
import { warp } from '../stereo';
import { downloadBlob } from '@openviet-framework/workbench';
import { metrics, type Run, type XY } from '../results';
import {
  RAMPS,
  evict,
  fit,
  levelFor,
  rampCss,
  tileRect,
  visibleTiles,
  zoomAt,
  type Info,
  type Style,
  type View,
} from './tiles';
import type { TileReply, TileRequest } from './tiles.worker';
import type { Base } from './measure';

type Sample = { d: number; x: number; y: number; z?: number };
type Volume = { base: number; cut: number; fill: number; area: number; skipped: number };
const f2 = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
// Tiles off screen are dropped past this; on-screen ones stay (a 4K canvas at DPR 2 needs more).
const CACHE = 64 * 2 ** 20;
export type Sources = {
  photos?: import('../photos').Photo[];
  revise?: (quality: import('../quality').Quality) => void;
};
type Live = {
  overlay?: { image: HTMLCanvasElement; size: number };
  mask?: { x: number; y: number; radius: number };
  home?: () => void;
  actual?: () => void;
  pick?: (x: number, y: number) => void;
  pts: XY[];
  style: Style;
  version: number;
  request: () => void;
  zoom?: (f: number) => void;
  measure: (m: TileRequest) => Promise<unknown>;
};

/** Ortho or DEM pane drawn from 256 px tiles made in a worker; DEM floats add heights and measurements. */
export function RasterView({
  run,
  name,
  children,
  photos,
  revise,
}: Sources & { run: Run; name: 'ortho' | 'dsm' | 'dtm'; children?: ReactNode }) {
  const r = run.report,
    grid = (name === 'ortho' && r.orthoGrid) || r.grid!,
    // SPEC 118 T044: tiles reopen only for other files, not for a new Run that lets the Ortho go.
    png = run.files.get(name + '.png'),
    tif = run.files.get(name + '.tif');
  const root = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    readout = useRef<HTMLSpanElement>(null);
  const [info, setInfo] = useState<Info>();
  const [error, setError] = useState('');
  const [inspect, inspectMode] = useState(false);
  const [spot, setSpot] = useState<{ east: number; north: number; index: number }>();
  const [radius, setRadius] = useState(2);
  const [url, setUrl] = useState('');
  const [pts, setPts] = useState<XY[]>([]);
  const [ramp, setRamp] = useState('Địa hình');
  const [shade, setShade] = useState(true);
  const [surface, setSurface] = useState<{ length: number; skipped: number }>();
  const [section, setSection] = useState<Sample[]>();
  const [vol, setVol] = useState<Volume>();
  const [base, setBase] = useState<'min' | 'mean' | 'value'>('min');
  const [baseValue, setBaseValue] = useState('');
  const range = ((name === 'dtm' ? r.dtmRange : r.dsmRange) ?? info?.range) as [number, number] | undefined;
  const style: Style = { ramp, shade, range: range ?? [0, 1] };
  // Everything the paint loop reads lives in one ref so handlers never see stale state.
  const s = useRef<Live>({ pts, style, version: 0, request: () => {}, measure: async () => undefined });
  const sources = run.files.get('ortho.sources'),
    block = r.config.sourceBlock;
  const [heat, setHeat] = useState('');
  const qa = name === 'ortho' ? run.files.get('ortho.quality') : undefined;
  const file = spot && photos?.[spot.index]?.file;
  useEffect(() => {
    if (!file?.size) {
      setUrl('');
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  s.current.pick =
    inspect && sources && block
      ? (x, y) => {
          const px = x * scale,
            py = y * scale;
          if (px < 0 || py < 0 || px >= grid.width || py >= grid.height) return;
          const offset = 2 * (Math.floor(py / block) * Math.ceil(grid.width / block) + Math.floor(px / block));
          void sources
            .slice(offset, offset + 2)
            .arrayBuffer()
            .then((buf) => {
              if (buf.byteLength !== 2) return;
              const camera = r.cameras[new Uint16Array(buf)[0] - 1];
              setSpot(
                camera
                  ? { east: grid.left + px * grid.gsd, north: grid.top - py * grid.gsd, index: camera.index }
                  : undefined,
              );
            })
            .catch(() => setError('Không đọc được sơ đồ ảnh nguồn.'));
        }
      : undefined;
  s.current.pts = pts;
  if (JSON.stringify(s.current.style) !== JSON.stringify(style)) {
    s.current.style = style;
    s.current.version++;
  }
  const values = !!info?.float;
  // Image pixels to metres on the result grid (a preview PNG may be smaller than the grid).
  const scale = info ? grid.width / info.levels[0].width : 1;
  const cell = scale * grid.gsd;
  s.current.mask =
    inspect && spot
      ? { x: (spot.east - grid.left) / cell, y: (grid.top - spot.north) / cell, radius: radius / cell }
      : undefined;
  // Back-project using the nearest sampled 3D point for a visual hint only.
  useEffect(() => {
    let alive = true;
    const st = s.current;
    st.overlay = undefined;
    st.request();
    if (heat && qa && block) {
      const w = Math.ceil(grid.width / block),
        h = Math.ceil(grid.height / block);
      if (qa.size !== 3 * w * h || w * h > 4000000) return;
      void qa
        .arrayBuffer()
        .then((buf) => {
          if (!alive) return;
          const data = new Uint8Array(buf),
            image = document.createElement('canvas');
          image.width = w;
          image.height = h;
          const ctx = image.getContext('2d')!,
            pixels = ctx.createImageData(w, h);
          for (let i = 0; i < w * h; i++) {
            const count = data[i * 3],
              risk =
                heat === 'geometry'
                  ? data[i * 3 + 2] / 255
                  : heat === 'coverage'
                    ? Math.max(0, 1 - count / 4)
                    : count < 2
                      ? 1
                      : Math.min(1, data[3 * i + 1] / 45);
            pixels.data.set([255 * risk, 195 * (1 - risk), 90, count ? 120 : 165], 4 * i);
          }
          ctx.putImageData(pixels, 0, 0);
          st.overlay = { image, size: block / scale };
          st.request();
        })
        .catch(() => setError('Không đọc được lớp kiểm tra.'));
    }
    return () => {
      alive = false;
    };
  }, [qa, heat, block, scale, grid.width, grid.height]);
  const camera = r.cameras.find((c) => c.index === spot?.index);
  const intrinsics = r.config.camera;
  function hint() {
    if (!spot || !camera?.rotation || !intrinsics || !r.points.length) return;
    const distance = (p: number[]) => (p[0] - spot!.east) ** 2 + (p[1] - spot!.north) ** 2;
    const nearest = r.points.reduce((a, b) => (distance(a) < distance(b) ? a : b));
    const [x, y, z] = [spot.east, spot.north, nearest[2]].map((v, i) => v - camera!.center[i]);
    const m = camera.rotation;
    const depth = m[6] * x + m[7] * y + m[8] * z;
    if (!(depth > 0)) return;
    const { cx, cy, focal, width, height } = intrinsics;
    const u = cx + (focal * (m[0] * x + m[1] * y + m[2] * z)) / depth;
    const v = cy + (focal * (m[3] * x + m[4] * y + m[5] * z)) / depth;
    const side = Math.max(width, height);
    let a = (u - width / 2) / side,
      b = (v - height / 2) / side;
    if (r.config.lens) [a, b] = warp(a, b, r.config.lens);
    const left = 0.5 + (a * side) / width,
      top = 0.5 + (b * side) / height;
    if (left >= 0 && left <= 1 && top >= 0 && top <= 1) return { left: left * 100 + '%', top: top * 100 + '%' };
  }
  const marker = hint();
  const map = ([x, y]: number[]) => [grid.left + x * scale * grid.gsd, grid.top - y * scale * grid.gsd];

  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext('2d')!,
      host = root.current!;
    const worker = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' });
    const tiles = new Map<string, { bitmap: ImageBitmap; version: number }>();
    const pending = new Map<number, (v: unknown) => void>();
    let levels: Info['levels'] | undefined,
      view: View | undefined,
      frame = 0,
      asked = new Set<string>(),
      keep = new Set<string>(),
      askedVersion = -1,
      bytes = 0,
      id = 0,
      hover: number[] | undefined,
      asking = false,
      drag: { x: number; y: number; view: View; moved: boolean } | undefined,
      added = 0,
      float = false;
    const st = s.current;
    st.measure = (m) => new Promise((ok) => (pending.set(++id, ok), worker.postMessage({ ...m, id })));
    const dpr = () => devicePixelRatio;
    const limits = () => [fit(levels![0], el.width, el.height).scale, 8 * dpr()];
    const paint = () => {
      frame = 0;
      const w = Math.round(el.clientWidth * dpr()),
        h = Math.round(el.clientHeight * dpr());
      if (!w || !h) return;
      if (el.width !== w || el.height !== h) {
        if (view && levels) {
          if (view.scale <= fit(levels[0], el.width, el.height).scale + 1e-6) view = undefined;
          else
            view = {
              ...view,
              x: view.x + (el.width - w) / (2 * view.scale),
              y: view.y + (el.height - h) / (2 * view.scale),
            };
        }
        [el.width, el.height] = [w, h];
      }
      if (!levels || !w || !h) return;
      view ??= fit(levels[0], w, h);
      const v = view,
        level = levelFor(v.scale, levels),
        keys = visibleTiles(v, w, h, levels, level),
        version = st.version;
      const draw = (key: string) => {
        // Drawn tiles move to the young end of the cache.
        const tile = tiles.get(key)!;
        tiles.delete(key);
        tiles.set(key, tile);
        const t = tileRect(key, levels!),
          x = Math.floor((t.x - v.x) * v.scale),
          y = Math.floor((t.y - v.y) * v.scale);
        ctx.drawImage(
          tile.bitmap,
          x,
          y,
          Math.ceil((t.x + t.width - v.x) * v.scale) - x,
          Math.ceil((t.y + t.height - v.y) * v.scale) - y,
        );
      };
      ctx.clearRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = v.scale < 2 * dpr();
      const missing = keys.filter((k) => tiles.get(k)?.version !== version);
      // Until a tile arrives, show the stale tile or the nearest coarser one already here.
      const under = new Set<string>();
      for (const k of missing) {
        if (tiles.has(k)) under.add(k);
        else
          for (let up = 1, [l, tx, ty] = k.split('/').map(Number); l + up < levels.length; up++) {
            const a = l + up + '/' + (tx >> up) + '/' + (ty >> up);
            if (tiles.has(a)) {
              under.add(a);
              break;
            }
          }
      }
      keep = new Set([...keys, ...under]);
      [...under].sort((a, b) => +b.split('/')[0] - +a.split('/')[0]).forEach(draw);
      keys.filter((k) => tiles.get(k)?.version === version).forEach(draw);
      if (st.overlay) {
        const { image, size } = st.overlay;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          image,
          -v.x * v.scale,
          -v.y * v.scale,
          image.width * size * v.scale,
          image.height * size * v.scale,
        );
        ctx.restore();
      }
      if (st.mask) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(
          (st.mask.x - v.x) * v.scale,
          (st.mask.y - v.y) * v.scale,
          Math.max(2, st.mask.radius * v.scale),
          0,
          Math.PI * 2,
        );
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 4 * dpr();
        ctx.stroke();
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 2 * dpr();
        ctx.setLineDash([6 * dpr(), 4 * dpr()]);
        ctx.stroke();
        ctx.restore();
      }
      const p = st.pts.map(([x, y]) => [(x - v.x) * v.scale, (y - v.y) * v.scale]);
      if (p.length) {
        const accent = getComputedStyle(host).getPropertyValue('--wb-active').trim() || '#2563eb';
        ctx.beginPath();
        p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (p.length > 2) {
          ctx.closePath();
          ctx.globalAlpha = 0.26;
          ctx.fillStyle = accent;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.lineWidth = 2 * dpr();
        ctx.strokeStyle = accent;
        ctx.stroke();
        ctx.fillStyle = accent;
        for (const [x, y] of p) ctx.fillRect(x - 4 * dpr(), y - 4 * dpr(), 8 * dpr(), 8 * dpr());
      }
      host.toggleAttribute('data-busy', missing.length > 0);
      // Ask again only for keys the worker has not queued; it replaces its queue with the new list.
      if (missing.some((k) => !asked.has(k)) || (missing.length && askedVersion !== version)) {
        [asked, askedVersion] = [new Set(missing), version];
        worker.postMessage({ type: 'tiles', keys: missing, style: st.style, version } satisfies TileRequest);
      }
    };
    const request = (st.request = () => void (frame ||= requestAnimationFrame(paint)));
    const showReadout = () => {
      if (!hover || !levels || !readout.current) return;
      const [x, y] = hover.map(Math.floor);
      const inside = x >= 0 && y >= 0 && x < levels[0].width && y < levels[0].height;
      if (!inside) return void (readout.current.textContent = '');
      const [X, Y] = map([x + 0.5, y + 0.5]);
      readout.current.textContent = `X ${f2(X)} · Y ${f2(Y)}` + (r.fit.epsg ? ` (EPSG:${r.fit.epsg})` : '');
      if (float && !asking) {
        asking = true;
        worker.postMessage({ type: 'value', x, y } satisfies TileRequest);
      }
    };
    const fail = (message: string) => {
      asking = false;
      asked.clear();
      for (const ok of pending.values()) ok(undefined);
      pending.clear();
      setError(message);
      host.toggleAttribute('data-busy', false);
    };
    // A worker that cannot start (module script blocked, CSP) only fires an error event.
    worker.onerror = (e) => fail(e.message || 'không chạy được luồng nền hiển thị ảnh');
    worker.onmessage = ({ data }: MessageEvent<TileReply>) => {
      if (data.type === 'info') {
        levels = data.info.levels;
        float = data.info.float;
        setInfo(data.info);
        request();
      } else if (data.type === 'tile') {
        // Size before close(): a closed ImageBitmap reports 0 x 0.
        const drop = (k: string) => {
          const t = tiles.get(k)!;
          bytes -= t.bitmap.width * t.bitmap.height * 4;
          t.bitmap.close();
          tiles.delete(k);
        };
        if (tiles.has(data.key)) drop(data.key);
        tiles.set(data.key, { bitmap: data.bitmap, version: data.version });
        bytes += data.bitmap.width * data.bitmap.height * 4;
        if (bytes > CACHE)
          for (const k of evict(
            [...tiles].map(([k, t]): [string, number] => [k, t.bitmap.width * t.bitmap.height * 4]),
            bytes,
            CACHE,
            keep,
          ))
            drop(k);
        request();
      } else if (data.type === 'idle') {
        asked.clear();
        request();
      } else if (data.type === 'value') {
        asking = false;
        const [x, y] = hover?.map(Math.floor) ?? [];
        if (readout.current && x === data.x && y === data.y)
          readout.current.textContent += data.z === undefined ? ' · Z không có' : ` · Z ${f2(data.z)} m`;
        else showReadout();
      } else if (data.type === 'measure') {
        pending.get(data.id)?.(data.result);
        pending.delete(data.id);
      } else fail(data.message);
    };
    // Compressed GeoTIFF blocks decode in helper workers, one MessagePort each, as a geotiff Pool.
    const helpers = Array.from({ length: tif ? Math.min(3, (navigator.hardwareConcurrency || 2) - 2) : 0 }, () => {
      const h = new Worker(new URL('./tiles.worker.ts', import.meta.url), { type: 'module' }),
        c = new MessageChannel();
      h.onerror = worker.onerror;
      h.postMessage({ type: 'helper', port: c.port1 } satisfies TileRequest, [c.port1]);
      return [h, c.port2] as const;
    });
    const ports = helpers.map(([, p]) => p);
    host.toggleAttribute('data-busy', true);
    worker.postMessage(
      { type: 'open', tif, png, gsd: grid.gsd, gridWidth: grid.width, range: !!range, ports } satisfies TileRequest,
      ports,
    );

    const at = (e: MouseEvent) => {
      const b = el.getBoundingClientRect();
      return [(e.clientX - b.left) * dpr(), (e.clientY - b.top) * dpr()];
    };
    const zoom = (factor: number, cx = el.width / 2, cy = el.height / 2) => {
      if (!view || !levels) return;
      const [min, max] = limits();
      view = zoomAt(view, factor, cx, cy, min, max);
      request();
    };
    const pan = (dx: number, dy: number) => {
      if (!view) return;
      view = { ...view, x: view.x - dx / view.scale, y: view.y - dy / view.scale };
      request();
    };
    const home = () => {
      if (levels) view = fit(levels[0], el.width, el.height);
      request();
    };
    st.zoom = zoom;
    st.home = home;
    st.actual = () => {
      if (!view) return;
      view = zoomAt(view, 1 / view.scale, el.width / 2, el.height / 2, 1, 1);
      request();
    };
    const on: [string, (e: never) => void, AddEventListenerOptions?][] = [
      [
        'wheel',
        (e: WheelEvent) => (e.preventDefault(), zoom(Math.exp(-e.deltaY * 0.002), ...at(e))),
        { passive: false },
      ],
      [
        'pointerdown',
        (e: PointerEvent) => {
          if (!view || e.button) return;
          el.setPointerCapture(e.pointerId);
          drag = { x: e.clientX, y: e.clientY, view, moved: false };
        },
      ],
      [
        'pointermove',
        (e: PointerEvent) => {
          if (view && drag && el.hasPointerCapture(e.pointerId)) {
            const dx = (e.clientX - drag.x) * dpr(),
              dy = (e.clientY - drag.y) * dpr();
            if (Math.hypot(dx, dy) > 3) drag.moved = true;
            if (drag.moved)
              ((view = { ...drag.view, x: drag.view.x - dx / drag.view.scale, y: drag.view.y - dy / drag.view.scale }),
                request());
            return;
          }
          if (!view) return;
          const [cx, cy] = at(e);
          hover = [view.x + cx / view.scale, view.y + cy / view.scale];
          showReadout();
        },
      ],
      ['pointerup', () => setTimeout(() => (drag = undefined))],
      [
        'click',
        (e: MouseEvent) => {
          if (!view || drag?.moved || e.detail > 1) return;
          const [cx, cy] = at(e);
          if (st.pick) return st.pick(view.x + cx / view.scale, view.y + cy / view.scale);
          added = performance.now();
          setPts((p) => [...p, [view!.x + cx / view!.scale, view!.y + cy / view!.scale]]);
        },
      ],
      [
        'dblclick',
        () => {
          // The first click of a double click placed a point; a double click only resets the view.
          if (!st.pick && performance.now() - added < 700) setPts((p) => p.slice(0, -1));
          home();
        },
      ],
      [
        'keydown',
        (e: KeyboardEvent) => {
          const step = 64 * dpr();
          const act: Record<string, () => void> = {
            ArrowLeft: () => pan(step, 0),
            ArrowRight: () => pan(-step, 0),
            ArrowUp: () => pan(0, step),
            ArrowDown: () => pan(0, -step),
            '+': () => zoom(1.5),
            '=': () => zoom(1.5),
            '-': () => zoom(1 / 1.5),
            Home: home,
          };
          if (act[e.key]) (e.preventDefault(), act[e.key]());
        },
      ],
    ];
    for (const [type, f, o] of on) el.addEventListener(type, f as EventListener, o);
    const resize = new ResizeObserver(request);
    resize.observe(el);
    return () => {
      worker.terminate();
      for (const [h] of helpers) h.terminate();
      // A replacement overlay can schedule paint before the next tile worker mounts.
      st.request = () => {};
      levels = undefined;
      cancelAnimationFrame(frame);
      resize.disconnect();
      for (const [type, f] of on) el.removeEventListener(type, f as EventListener);
      for (const t of tiles.values()) t.bitmap.close();
      tiles.clear();
    };
  }, [png, tif, name, grid.gsd, grid.width]);
  // Redraw for new points or style; measurements follow the points.
  useEffect(() => s.current.request(), [pts, ramp, shade, range?.[0], range?.[1], spot, radius, inspect, cell]);
  useEffect(() => {
    setSection(undefined);
    setVol(undefined);
    setSurface(undefined);
    if (!values || pts.length < 2) return;
    let live = true;
    void s.current
      .measure({ type: 'measure', id: 0, kind: 'length', points: pts })
      .then((v) => live && setSurface(v as typeof surface));
    return () => void (live = false);
  }, [pts, values]);

  const { area, distance } = metrics(pts.map((p) => map(p) as XY));
  const csv = () =>
    section &&
    downloadBlob(
      new Blob(
        [
          'khoang_cach_m,x,y,z\n' +
            section
              .map((p) =>
                [p.d.toFixed(3), ...map([p.x, p.y]).map((v) => v.toFixed(3)), p.z?.toFixed(3) ?? ''].join(','),
              )
              .join('\n') +
            '\n',
        ],
        {
          type: 'text/csv',
        },
      ),
      `mat-cat-${name}.csv`,
    );
  const button = (label: string, click: () => void, disabled = false, pressed?: boolean) => (
    <button type="button" onClick={click} disabled={disabled} aria-pressed={pressed}>
      {label}
    </button>
  );
  return (
    <div className="fly-view" ref={root} data-raster={name}>
      <div className="fly-viewbar" role="toolbar" aria-label="Công cụ xem và đo">
        {children}
        {button('Vừa khung', () => s.current.home?.())}
        {button('1:1', () => s.current.actual?.())}
        {document.fullscreenEnabled &&
          button('Toàn màn hình', () => {
            void (document.fullscreenElement ? document.exitFullscreen() : root.current!.requestFullscreen()).catch(
              () => setError('Trình duyệt chặn toàn màn hình.'),
            );
          })}
        {name === 'ortho' &&
          sources &&
          block &&
          button(
            'Ảnh nguồn',
            () => {
              inspectMode(!inspect);
              setSpot(undefined);
            },
            false,
            inspect,
          )}
        {qa && (
          <>
            <select aria-label="Lớp kiểm tra Ortho" value={heat} onChange={(e) => setHeat(e.target.value)}>
              <option value="">Ảnh ghép</option>
              <option value="coverage">Độ phủ ảnh</option>
              {r.config.riskFraction != null && <option value="geometry">Rủi ro hình học</option>}
              <option value="difference">Sai khác màu</option>
            </select>
            {heat && (
              <small>
                {heat === 'geometry'
                  ? 'Đỏ có nguy cơ méo, thiếu cao độ hoặc thiếu ảnh kiểm chứng'
                  : heat === 'coverage'
                    ? 'Đỏ ít ảnh · xanh từ 4 ảnh'
                    : 'Đỏ sai khác lớn hoặc thiếu ảnh đối chiếu'}
              </small>
            )}
          </>
        )}
        {inspect && !spot && <small>Nhấp lên bình đồ để xem ảnh ưu tiên.</small>}
        <button type="button" aria-label="Phóng to" onClick={() => s.current.zoom?.(1.5)}>
          +
        </button>
        <button type="button" aria-label="Thu nhỏ" onClick={() => s.current.zoom?.(1 / 1.5)}>
          −
        </button>
        {button('Lùi điểm', () => setPts(pts.slice(0, -1)), !pts.length)}
        {button('Đo lại', () => setPts([]), !pts.length)}
        <span>
          Đường đo {distance.toFixed(2)} m{surface && ` · theo bề mặt ${surface.length.toFixed(2)} m`} · Diện tích{' '}
          {area.toFixed(2)} m²
        </span>
        {name !== 'ortho' &&
          (values ? (
            <>
              <select aria-label="Thang màu" value={ramp} onChange={(e) => setRamp(e.target.value)}>
                {Object.keys(RAMPS).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              {button('Bóng địa hình', () => setShade(!shade), false, shade)}
              {range && (
                <span>
                  <i
                    aria-hidden
                    style={{ display: 'inline-block', width: 64, height: 8, marginRight: 4, background: rampCss(ramp) }}
                  />
                  {range.map((v) => v.toFixed(2)).join(' – ')} m
                </span>
              )}
              {button(
                'Mặt cắt',
                () =>
                  void s.current
                    .measure({ type: 'measure', id: 0, kind: 'profile', points: pts })
                    .then((v) => setSection(v as Sample[])),
                pts.length < 2,
              )}
              <select
                aria-label="Mặt đáy thể tích"
                value={base}
                onChange={(e) => setBase(e.target.value as typeof base)}
              >
                <option value="min">Đáy: thấp nhất trên biên</option>
                <option value="mean">Đáy: trung bình biên</option>
                <option value="value">Đáy: cao độ nhập</option>
              </select>
              {base === 'value' && (
                <input
                  aria-label="Cao độ mặt đáy (m)"
                  type="number"
                  step="0.01"
                  value={baseValue}
                  onChange={(e) => setBaseValue(e.target.value)}
                  style={{ width: 80 }}
                />
              )}
              {button(
                'Thể tích',
                () =>
                  void s.current
                    .measure({
                      type: 'measure',
                      id: 0,
                      kind: 'volume',
                      points: pts,
                      base: (base === 'value' ? Number(baseValue) : base) as Base,
                    })
                    .then((v) => setVol(v as Volume)),
                pts.length < 3 || (base === 'value' && !Number.isFinite(parseFloat(baseValue))),
              )}
            </>
          ) : (
            info && (
              <span>
                {range && `Thang màu ${range.map((v) => v.toFixed(2)).join(' – ')} m · `}Kết quả chỉ có ảnh PNG xem
                trước nên không đọc được cao độ; công cụ cao độ, mặt cắt và thể tích bị ẩn.
              </span>
            )
          ))}
        {/* Room for the longest readout so the wrapping toolbar does not move the canvas under the pointer. */}
        <span
          ref={readout}
          aria-live="off"
          style={{ minWidth: '52ch', minHeight: '1lh', fontVariantNumeric: 'tabular-nums' }}
        />
        {info && <small>{info.source}</small>}
        {name === 'ortho' && run.webOrtho && !r.config.orthoAlgorithm && (
          <small role="status">Bình đồ đã lưu từ bản cũ. Chọn Quy trình → Tạo Ortho… để ghép lại từ ảnh gốc.</small>
        )}
      </div>
      {error && (
        <p role="alert">
          Không hiển thị được {name}: {error}
        </p>
      )}
      {vol && (
        <p role="status">
          Mặt đáy {f2(vol.base)} m · Đào {f2(vol.cut)} m³ · Đắp {f2(vol.fill)} m³ · Diện tích {f2(vol.area)} m²
          {vol.skipped ? ` · bỏ ${vol.skipped} ô NoData` : ''}
        </p>
      )}
      {section && <Section samples={section} csv={csv} close={() => setSection(undefined)} />}
      {inspect && spot && (
        <aside className="fly-source">
          <strong>
            Ảnh ưu tiên · {f2(spot.east)} / {f2(spot.north)}
          </strong>
          <select
            aria-label="Ảnh thay thế"
            value={spot.index}
            onChange={(e) => setSpot({ ...spot, index: +e.target.value })}
          >
            {r.cameras.map(({ index }) => (
              <option key={index} value={index}>
                {photos?.[index]?.name || photos?.[index]?.file.name || String(index + 1)}
              </option>
            ))}
          </select>
          {url ? (
            <div className="fly-original">
              <img src={url} alt="Đối chiếu ảnh gốc" />
              {marker && (
                <span style={marker} title="Vị trí ước tính">
                  +
                </span>
              )}
            </div>
          ) : (
            <small>Thêm lại ảnh gốc để đối chiếu.</small>
          )}
          {revise && r.config.quality && (
            <>
              <label>
                Bán kính (m){' '}
                <input
                  type="number"
                  min=".3"
                  max="100"
                  step=".1"
                  value={radius}
                  onChange={(e) => setRadius(+e.target.value)}
                />
              </label>
              {button(
                'Ghép lại với vùng ưu tiên',
                () =>
                  revise({ ...r.config.quality!, edits: [...(r.config.quality!.edits ?? []), { ...spot, radius }] }),
                !url || radius < 0.3 || radius > 100 || (r.config.quality.edits?.length ?? 0) >= 100,
              )}
              {pts.length >= 3 ? (
                button(
                  'Ưu tiên trong đa giác đo',
                  () =>
                    revise({
                      ...r.config.quality!,
                      edits: [
                        ...(r.config.quality!.edits ?? []),
                        { ...spot, radius: 2, polygon: pts.map((p) => map(p) as XY) },
                      ],
                    }),
                  !url || pts.length > 512 || !area || (r.config.quality.edits?.length ?? 0) >= 100,
                )
              ) : (
                <small>Để khoanh vùng, tắt Ảnh nguồn, đo ít nhất 3 đỉnh rồi chọn lại ảnh nguồn.</small>
              )}
              {!!r.config.quality.edits?.length &&
                button('Hoàn tác vùng cuối', () =>
                  revise({ ...r.config.quality!, edits: r.config.quality!.edits!.slice(0, -1) }),
                )}
              <small>
                {camera?.rotation && !marker
                  ? 'Điểm ước tính ngoài khung. Chọn ảnh khác.'
                  : 'Dấu + chỉ vị trí ước tính. Tính lại Ortho từ DEM, có thể dùng ảnh khác ở nơi bị che.'}
              </small>
            </>
          )}
        </aside>
      )}
      <canvas
        ref={canvas}
        className="fly-raster"
        tabIndex={0}
        role="img"
        style={{ cursor: 'crosshair' }}
        aria-label={`${name === 'ortho' ? 'Bình đồ' : name.toUpperCase()}: cuộn để phóng, kéo để dịch, phím mũi tên và + − để điều khiển, nhấp để đặt điểm đo, nhấp đúp hoặc Home để xem toàn cảnh`}
      />
    </div>
  );
}

function Section({ samples, csv, close }: { samples: Sample[]; csv: () => void; close: () => void }) {
  const ok = samples.filter((p) => p.z !== undefined) as Required<Sample>[];
  const lo = Math.min(...ok.map((p) => p.z)),
    hi = Math.max(...ok.map((p) => p.z)),
    end = samples[samples.length - 1]?.d || 1;
  const pts = ok.map((p) => `${(p.d / end) * 600},${120 - ((p.z - lo) / (hi - lo || 1)) * 110}`).join(' ');
  return (
    <figure style={{ margin: 0, padding: '4px 8px' }}>
      <svg
        viewBox="0 0 600 125"
        preserveAspectRatio="none"
        style={{ width: '100%', height: 120 }}
        role="img"
        aria-label="Mặt cắt dọc tuyến"
      >
        <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>
        Mặt cắt {end.toFixed(2)} m · cao độ {ok.length ? `${lo.toFixed(2)} – ${hi.toFixed(2)}` : '—'} m ·{' '}
        {samples.length} mẫu
        {samples.length - ok.length ? ` · ${samples.length - ok.length} mẫu NoData` : ''}{' '}
        <button type="button" onClick={csv}>
          Tải CSV
        </button>{' '}
        <button type="button" onClick={close}>
          Đóng
        </button>
      </figcaption>
    </figure>
  );
}
