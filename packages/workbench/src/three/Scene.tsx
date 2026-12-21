import { createPortal } from 'react-dom';
import { useContext } from 'react';
import { WorkbenchContext } from '../WorkbenchContext';
import { SceneDock, useSceneDock } from './SceneDock';
import { Menubar, Toolbar, useCommands, type Action } from '../DesktopChrome';
import { ToolIcon } from '../gis/ToolIcon';
import '../gis/desktop.css';
import { useEffect, useRef, useState, useMemo } from 'react';
import * as T from 'three';
import { useIdentity } from '../identity/IdentityContext';
import { sceneCatalog as catalog, crsLabel } from '../gis/displayCrs';
import { local, type XYZ } from '../gis/pointCloud';
import { engine, load, release, type Layer, type Source } from './engine';
import { storage } from './store';
import { analyze, geo } from './analysis';
import './scene.css';
type Props = { active: boolean; incoming?: File[]; consumed?: () => void; onMap?: (file: File) => void };
export default function Scene(props: Props) {
  const { principal, token, serverUrl } = useIdentity();
  if (!principal) return null;
  const owner = JSON.stringify([serverUrl, principal.tenant_id, principal.user_id]);
  return <Studio key={owner} {...props} owner={owner} token={token} />;
}
type Engine = Awaited<ReturnType<typeof engine>>;
type Store = Awaited<ReturnType<typeof storage>>;
const fmt = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
function original(q: T.Vector3, o: XYZ, epsg: number): XYZ {
  if (epsg === 3857) {
    const r = 6378137,
      d = Math.PI / 180;
    const [lon, lat, z] = original(q, [o[0] / r / d, Math.atan(Math.sinh(o[1] / r)) / d, o[2]], 4326);
    return [r * lon * d, r * Math.asinh(Math.tan(lat * d)), z];
  }
  if (epsg !== 4326) return [q.x + o[0], q.y + o[1], q.z + o[2]];
  const to = local(4326, o),
    a = to([o[0] + 0.00001, o[1], o[2]])[0],
    b = to([o[0], o[1] + 0.00001, o[2]])[1];
  let x = o[0],
    y = o[1],
    z = o[2];
  for (let i = 0; i < 6; i++) {
    const p = to([x, y, z]);
    x += ((q.x - p[0]) * 0.00001) / a;
    y += ((q.y - p[1]) * 0.00001) / b;
    z += q.z - p[2];
  }
  return [x, y, z];
}
export function Studio({
  active,
  incoming,
  consumed,
  onMap,
  owner,
  token,
}: Props & { owner: string; token: string }) {
  const host = useRef<HTMLDivElement>(null),
    file = useRef<HTMLInputElement>(null),
    app = useRef<Engine | undefined>(undefined),
    store = useRef<Store | undefined>(undefined);
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [msg, say] = useState('Khởi tạo…'),
    [sync, status] = useState(''),
    [cloud, enable] = useState(false);
  const [layers, set] = useState<Layer[]>([]),
    all = useRef<Layer[]>([]),
    origin = useRef<XYZ | undefined>(undefined),
    abort = useRef(new AbortController());
  const [epsg, crs] = useState(0),
    [wire, lines] = useState(false),
    [mode, tool] = useState('view'),
    [marks, mark] = useState<XYZ[]>([]),
    [base, level] = useState('');
  const start = useRef([0, 0]),
    last = useRef<File[] | undefined>(undefined),
    [revision, tick] = useState(0);
  const closed = mode === 'area',
    grid = layers.find((l) => l.visible && l.grid)?.grid;
  const calculation = useMemo(() => {
    if (marks.length < (closed ? 3 : 2)) return;
    try {
      return analyze(marks, epsg, closed, grid, base === '' ? undefined : Number(base));
    } catch (e) {
      return String(e);
    }
  }, [marks, epsg, closed, grid, base]);
  function change(next: Layer[]) {
    all.current = next;
    set(next);
    tick((v) => v + 1);
  }
  async function add(sources: Source[], signal: AbortSignal, restore = false, merge?: () => Promise<void>) {
    setBusy(true);
    say('Đang đọc dữ liệu…');
    const added: Layer[] = [];
    let ref = merge ? undefined : origin.current,
      code = merge ? undefined : all.current[0]?.epsg;
    try {
      if (sources.length + (merge ? 0 : all.current.length) > 24) throw Error('Tối đa 24 lớp.');
      for (const src of sources) {
        if (src.files.length > 4096) throw Error('Tối đa 4096 tệp mỗi lớp.');
        const data = await load(src, ref, code, signal, () => {
          if (!signal.aborted) app.current?.draw();
        });
        added.push(data.layer);
        signal.throwIfAborted();
        ref = data.origin;
        code = data.layer.epsg;
        if (added.concat(merge ? [] : all.current).reduce((n, l) => n + l.count, 0) > 5000000)
          throw Error('Vượt ngân sách 5 triệu đỉnh hiển thị.');
      }
      if (!added.length && !merge) {
        say('Sẵn sàng');
        return;
      }
      if (merge) {
        await merge();
        signal.throwIfAborted();
        for (const old of all.current) {
          app.current!.scene.remove(old.root);
          old.cleanup();
        }
        mark([]);
      }
      const next = merge ? added : all.current.concat(added);
      origin.current = ref;
      crs(code || 0);
      for (const l of added) {
        l.root.visible = l.visible;
        l.root.userData.alpha = l.opacity;
        l.root.userData.wire = wire;
        app.current!.scene.add(l.root);
      }
      app.current!.fit(next.filter((l) => l.visible).map((l) => l.root));
      if (restore) {
        all.current = next;
        set(next);
      } else change(next);
      say('Đã mở ' + added.length + ' lớp');
    } catch (e) {
      added.forEach((l) => l.cleanup());
      if (!signal.aborted) say(String(e));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function open(files: File[]) {
    if (!files.length || busy || !ready) return;
    try {
      const tiles = files.find((f) => /^tileset\.json$/i.test(f.name));
      if (tiles) {
        await add(
          [
            {
              files: [tiles, ...files.filter((f) => f !== tiles)],
              epsg,
              id: crypto.randomUUID(),
              visible: true,
              opacity: 1,
            },
          ],
          abort.current.signal,
        );
        return;
      }
      const main = files.filter((f) => /\.(obj|fbx|glb|gltf|ply|stl|las|laz|tiff?)$/i.test(f.name));
      if (!main.length) throw Error('Chưa chọn nguồn hỗ trợ.');
      const side = files.filter((f) => !main.includes(f));
      if (side.length && main.length > 1) throw Error('Mở riêng mỗi mô hình cùng vật liệu.');
      await add(
        main.map((f) => ({ files: [f, ...side], epsg, id: crypto.randomUUID(), visible: true, opacity: 1 })),
        abort.current.signal,
      );
    } catch (e) {
      say(String(e));
    }
  }
  useEffect(() => {
    const a = new AbortController();
    abort.current = a;
    const node = host.current!;
    void (async () => {
      const api = await engine(node);
      if (a.signal.aborted) {
        api.dispose();
        return;
      }
      app.current = api;
      say('Đang khôi phục dữ liệu…');
      let restoring=false;
      try {
        const db = await storage(owner);
        if (a.signal.aborted) return;
        store.current = db;
        const saved = await db.restore();
        if (a.signal.aborted) return;
        enable(localStorage.getItem(db.scope) === 'on');
        restoring=saved.length>0;
        if (restoring) await add(saved, a.signal, true);
      } catch (e) {
        store.current = undefined;
        status('Không tự lưu được · ' + String(e));
      }
      if (!a.signal.aborted) {
        setReady(true);
        if(!restoring)say('Sẵn sàng');
      }
    })().catch((e) => say(String(e)));
    return () => {
      a.abort();
      all.current.forEach((l) => l.cleanup());
      app.current?.dispose();
      app.current = undefined;
      all.current = [];
    };
  }, [owner]);
  useEffect(() => {
    if (ready && active && !busy && incoming && incoming !== last.current) {
      last.current = incoming;
      consumed?.();
      void open(incoming);
    }
  }, [incoming, active, busy, ready]);
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    const db = store.current;
    if (!ready || !db) return;
    const a = new AbortController();
    async function send() {
      if (!cloud || a.signal.aborted) return;
      if (!navigator.onLine) {
        status('Đã lưu máy · Chờ mạng');
        return;
      }
      status('Đang đồng bộ…');
      try {
        const merged = await db!.remote(token, a.signal).push();
        if (merged && !a.signal.aborted) {
          status('Hợp nhất lớp Cloud…');
          await add(merged.sources, a.signal, false, merged.ack);
          return;
        }
        if (!a.signal.aborted) status('Đã đồng bộ');
      } catch (e) {
        if (!a.signal.aborted) status('Chờ đồng bộ · ' + String(e));
      }
    }
    if (revision) {
      status('Đang lưu…');
      queue.current = queue.current
        .then(() => db.save(layers))
        .then(() => {
          if (!a.signal.aborted) {
            status('Đã lưu máy');
            void send();
          }
        })
        .catch((e) => status('Lỗi lưu · ' + String(e)));
    } else void send();
    const retry = () => void queue.current.then(send);
    window.addEventListener('online', retry);
    const poll = cloud
      ? window.setInterval(() => {
          if (navigator.onLine && !document.hidden) retry();
        }, 90000)
      : undefined;
    return () => {
      a.abort();
      clearInterval(poll);
      window.removeEventListener('online', retry);
    };
  }, [revision, cloud, token, ready]);
  useEffect(() => {
    const api = app.current;
    if (!api) return;
    for (const l of layers) {
      l.root.visible = l.visible;
      l.root.userData.alpha = l.opacity;
      l.root.userData.wire = wire;
      l.root.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Points)
          for (const m of [o.material].flat()) {
            m.userData.original ??= [m.opacity, m.transparent];
            m.opacity = m.userData.original[0] * l.opacity;
            m.transparent = l.opacity < 1 || m.userData.original[1];
            if ('wireframe' in m) m.wireframe = wire;
          }
      });
    }
    api.draw();
  }, [layers, wire, active]);
  useEffect(() => {
    const api = app.current;
    if (!api || !marks.length || !origin.current) return;
    const pts = marks.map(local(epsg, origin.current)).map((v) => new T.Vector3(...v));
    if (closed) pts.push(pts[0]);
    const g = new T.BufferGeometry().setFromPoints(pts);
    const line = new T.Line(g, new T.LineBasicMaterial({ color: 0xffc04d, depthTest: false }));
    line.add(
      new T.Points(
        g,
        new T.PointsMaterial({ size: 8, sizeAttenuation: false, color: 0xffc04d, depthTest: false }),
      ),
    );
    api.scene.add(line);
    api.draw();
    return () => {
      api.scene.remove(line);
      release(line);
      if (app.current === api) api.draw();
    };
  }, [marks, closed]);
  const visible = layers.filter((l) => l.visible).map((l) => l.root);
  const calc = typeof calculation === 'object' ? calculation : undefined;
  async function pull() {
    if (!store.current) return;
    setBusy(true);
    try {
      const sources = await store.current.remote(token, abort.current.signal).pull();
      await add(sources, abort.current.signal);
    } catch (e) {
      say(String(e));
    } finally {
      setBusy(false);
    }
  }

  const dock = useSceneDock(owner);
  const context = useContext(WorkbenchContext);
  useEffect(() => {
    const node = host.current,
      api = app.current;
    if (!node || !api || !ready) return;
    const paint = () => {
      api.scene.background = new T.Color(getComputedStyle(node).backgroundColor);
      api.draw();
    };
    const observer = new MutationObserver(paint);
    for (let el: HTMLElement | null = node; el; el = el.parentElement)
      observer.observe(el, {
        attributes: true,
        attributeFilter: ['class', 'data-theme', 'data-palette', 'style'],
      });
    paint();
    return () => observer.disconnect();
  }, [ready, active]);
  const choose = (key: string) => {
    tool(key);
    mark([]);
    dock.focus();
  };
  const files: Action[] = [
    {
      id: 'open',
      title: 'Mở tệp',
      glyph: 'open',
      key: 'Ctrl+O',
      run: () => file.current?.click(),
      off: !ready || busy ? 'Đang xử lý' : '',
    },
    {
      id: 'cloud',
      title: 'Mở bản Cloud mới nhất',
      glyph: 'database',
      run: () => void pull(),
      off: layers.length ? 'Cần cảnh trống' : busy || !store.current ? 'Chưa sẵn sàng' : '',
    },
  ];
  const view: Action[] = [
    { id: 'layers', title: 'Lớp dữ liệu', glyph: 'panel', run: dock.toggle, pressed: dock.shown },
    {
      id: 'fit',
      title: 'Toàn cảnh',
      glyph: 'fit',
      run: () => {
        dock.focus();
        app.current?.fit(visible);
      },
    },
    {
      id: 'top',
      title: 'Nhìn từ trên',
      glyph: 'layerFit',
      run: () => {
        dock.focus();
        app.current?.fit(visible, true);
      },
    },
    { id: 'wire', title: 'Khung lưới', glyph: 'grid', run: () => lines(!wire), pressed: wire },
    { id: 'reset', title: 'Khôi phục bố cục mặc định', glyph: 'refresh', run: dock.reset },
  ];
  const measure: Action[] = [
    { id: 'view', title: 'Xoay', glyph: 'pan', run: () => choose('view'), pressed: mode === 'view' },
    {
      id: 'line',
      title: 'Đo dài / Mặt cắt',
      glyph: 'distance',
      run: () => choose('line'),
      pressed: mode === 'line',
    },
    {
      id: 'area',
      title: 'Diện tích / Đào đắp',
      glyph: 'area',
      run: () => choose('area'),
      pressed: mode === 'area',
    },
    {
      id: 'undo',
      title: 'Lùi',
      glyph: 'previous',
      run: () => mark(marks.slice(0, -1)),
      off: marks.length ? '' : 'Chưa chọn điểm',
    },
    {
      id: 'clear',
      title: 'Xóa đo',
      glyph: 'clear',
      run: () => mark([]),
      off: marks.length ? '' : 'Chưa chọn điểm',
    },
  ];
  const actions = [...files, ...view, ...measure];
  actions.forEach((a) => (a.scope = 'three'));
  useCommands(context?.commands, actions, active, 'three', 'OpenViet 3D');
  return (
    <div className="ov3">
      <header className="ovg-desktop fly-chrome">
        <div className="ovg-command-line">
          <Menubar label="Trình đơn 3D" items={{ Tệp: files, Xem: view, 'Đo đạc': measure }} />
          <input
            hidden
            multiple
            type="file"
            disabled={!ready||busy}
            ref={file}
            onChange={(e) => {
              void open(Array.from(e.target.files || []));
              e.target.value = '';
            }}
          />
          <select
            aria-label="Hệ tọa độ"
            value={epsg}
            disabled={!!layers.length || busy}
            onChange={(e) => crs(+e.target.value)}
          >
            <option value={0}>Tọa độ cục bộ</option>
            {catalog.map((c) => (
              <option key={c.code} value={c.code}>
                {crsLabel(c)}
              </option>
            ))}
          </select>
        </div>
        <div className="ovg-tools-row">
          <Toolbar
            label="Thanh công cụ 3D"
            groups={[
              ['Tệp', files.slice(0, 1)],
              ['Xem', view.slice(0, 4)],
              ['Đo đạc', measure],
            ]}
          />
          <span className="ov3sync">{sync}</span>
        </div>
      </header>
      <SceneDock
        dock={dock}
        layers={
          <aside>
            <strong>{layers.length} lớp dữ liệu</strong>
            {!layers.length && <p>Chọn mô hình cùng các tệp vật liệu. Với DEM, chọn hệ chiếu theo mét.</p>}
            {layers.map((l) => (
              <section key={l.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={l.visible}
                    disabled={busy}
                    onChange={() => {
                      mark([]);
                      change(layers.map((i) => (i === l ? { ...l, visible: !l.visible } : i)));
                    }}
                  />
                  {l.files[0].name}
                </label>
                <small>
                  {l.root.userData.bounds
                    ? '3D Tiles · ' + (l.files.length - 1) + ' tệp'
                    : (l.root.userData.stats ? 'Xem trước · ' : '') +
                      fmt(l.count) +
                      ' / ' +
                      fmt(l.total) +
                      ' đỉnh'}
                </small>
                <input
                  aria-label="Độ mờ"
                  type="range"
                  min=".05"
                  max="1"
                  step=".05"
                  value={l.opacity}
                  onChange={(e) => change(layers.map((i) => (i === l ? { ...l, opacity: +e.target.value } : i)))}
                />
                <button onClick={() => app.current?.fit([l.root])}>Định vị</button>
                <button
                  disabled={busy}
                  onClick={() => {
                    app.current!.scene.remove(l.root);
                    l.cleanup();
                    mark([]);
                    if (layers.length === 1) {
                      origin.current = undefined;
                      crs(0);
                    }
                    change(layers.filter((i) => i !== l));
                  }}
                >
                  Gỡ
                </button>
              </section>
            ))}
            <section>
              <label>
                <input
                  type="checkbox"
                  disabled={!store.current}
                  checked={cloud}
                  onChange={(e) => {
                    localStorage.setItem(store.current!.scope, e.target.checked ? 'on' : 'off');
                    enable(e.target.checked);
                  }}
                />
                Đồng bộ Cloud riêng tư
              </label>
              <small>{sync}</small>
              <button disabled={busy || !!layers.length || !store.current} onClick={() => void pull()}>
                Mở bản Cloud mới nhất
              </button>
            </section>
          </aside>
        }
      />
      {createPortal(
        <div
          className="ov3stage"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void open(Array.from(e.dataTransfer.files));
          }}
        >
          <div
            className="ov3canvas"
            tabIndex={0}
            ref={host}
            onKeyDown={(e) => {
              const a = app.current;
              if (!a) return;
              const v = a.camera.position.clone().sub(a.controls.target);
              if (['+', '-', '='].includes(e.key)) v.multiplyScalar(e.key === '-' ? 1.15 : 0.87);
              else if (e.key.startsWith('Arrow'))
                v.applyAxisAngle(
                  e.key === 'ArrowUp' || e.key === 'ArrowDown' ? new T.Vector3(1, 0, 0) : a.camera.up,
                  ['ArrowLeft', 'ArrowUp'].includes(e.key) ? 0.1 : -0.1,
                );
              else return;
              e.preventDefault();
              a.camera.position.copy(v.add(a.controls.target));
              a.controls.update();
            }}
            onPointerDown={(e) => (start.current = [e.clientX, e.clientY])}
            onPointerUp={(e) => {
              if (
                mode === 'view' ||
                busy ||
                e.button ||
                !origin.current ||
                Math.hypot(e.clientX - start.current[0], e.clientY - start.current[1]) > 4
              )
                return;
              const q = app.current!.pick(
                e.clientX,
                e.clientY,
                grid ? layers.filter((l) => l.grid === grid).map((l) => l.root) : visible,
              );
              if (!q) {
                say('Chưa chọn trúng bề mặt');
                return;
              }
              const point = original(q, origin.current, epsg);
              if (marks.length < 500) mark([...marks, point]);
              say(point.map((v) => v.toFixed(epsg === 4326 ? 7 : 3)).join(' · '));
            }}
          />
          <small
            data-stream-status=""
            style={{ position: 'absolute', bottom: 4, right: 8, pointerEvents: 'none', background: '#102131cc' }}
          />
          {!layers.length && (
            <div className="ov3empty">
              <ToolIcon name="model" />
              <b>Kéo mô hình vào đây</b>
              <button disabled={!ready || busy} onClick={() => file.current?.click()}>
                Chọn tệp từ máy
              </button>
              <p>
                OBJ + MTL · GLB · glTF · FBX · STL · PLY
                <br />
                LAS · LAZ · GeoTIFF DEM · 3D Tiles (JSON + GLB)
              </p>
            </div>
          )}
          {mode !== 'view' && (
            <div className="ov3stats">
              {grid && <small>Đo trên DEM đầu tiên đang hiện</small>}
              {closed && grid && (
                <label>
                  Cốt (m){' '}
                  <input
                    type="number"
                    placeholder="Thấp nhất"
                    value={base}
                    onChange={(e) => level(e.target.value)}
                  />
                </label>
              )}
              {!calculation
                ? 'Chọn ' + (closed ? 'ít nhất 3' : 'ít nhất 2') + ' điểm'
                : typeof calculation === 'string'
                  ? calculation
                  : calc && (
                      <>
                        <div>
                          Dài {fmt(calc.sd)} · Ngang {fmt(calc.hd)} · ΔH {fmt(calc.dh)} {calc.unit}
                        </div>
                        {calc.area !== undefined && (
                          <div>
                            Diện tích {fmt(calc.area)} {calc.unit}²
                          </div>
                        )}
                        {calc.earth && (
                          <div>
                            Cốt {fmt(calc.earth.base)} m · Đào {fmt(calc.earth.cut)} m³ · Đắp{' '}
                            {fmt(calc.earth.fill)} m³ · Bỏ {calc.earth.skipped} ô
                          </div>
                        )}
                        {!!calc.section.length && (
                          <button
                            onClick={() => {
                              const url = URL.createObjectURL(
                                new Blob([
                                  'distance_m,height_m\n' +
                                    calc.section.map((p) => p.d + ',' + (p.z ?? '')).join('\n'),
                                ]),
                              );
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = 'mat-cat.csv';
                              a.click();
                              setTimeout(() => URL.revokeObjectURL(url), 1000);
                            }}
                          >
                            Mặt cắt CSV · {calc.section.length} mẫu
                          </button>
                        )}
                        {onMap && (
                          <button
                            disabled={!epsg}
                            onClick={() =>
                              void geo(marks, epsg, closed)
                                .then(onMap)
                                .catch((e) => say(String(e)))
                            }
                          >
                            Gửi GIS
                          </button>
                        )}
                      </>
                    )}
            </div>
          )}
        </div>,
        dock.target,
      )}
      <footer role="status">
        <span>
          {app.current?.backend} · {msg}
        </span>
        <span>
          {layers.filter((l) => l.visible).length} / {layers.length} lớp hiện
        </span>
      </footer>
    </div>
  );
}
