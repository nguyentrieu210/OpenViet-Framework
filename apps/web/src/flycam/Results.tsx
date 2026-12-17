import { useState, useRef, useEffect, type ReactNode } from 'react';
import { downloadBlob } from '@openviet-framework/workbench';
import { metrics, type Run, type Result, type XY } from './results';
import { native } from './desktop';
import { Publish, type StartWeb } from './Publish';

function Scene({ r }: { r: Result }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!,
      ctx = el.getContext('2d')!;
    const data = [...r.points, ...r.cameras.map((v) => v.center)];
    const center = [0, 1, 2].map((k) => data.reduce((s, v) => s + v[k], 0) / data.length);
    const local = data.map((p) => p.map((v, i) => (i < 3 ? v - center[i] : v)));
    const radius = local.reduce((a, p) => Math.max(a, Math.hypot(p[0], p[1], p[2])), 0.001);
    let yaw = 0,
      pitch = -0.42,
      zoom = 1.28;
    function draw() {
      const w = (el.width = el.clientWidth * devicePixelRatio),
        h = (el.height = el.clientHeight * devicePixelRatio);
      const scale = (Math.min(w, h) * zoom * 0.45) / radius;
      const a = Math.cos(yaw),
        b = Math.sin(yaw),
        c = Math.cos(pitch),
        d = Math.sin(pitch);
      const projected = local.map(([x, y, z, ...rgb], i) => ({
        x: w / 2 + (a * x - b * y) * scale,
        y: h / 2 - ((b * x + a * y) * c - z * d) * scale,
        depth: (b * x + a * y) * d + z * c,
        rgb,
        i,
      }));
      const camera = getComputedStyle(el).getPropertyValue('--fly-camera').trim() || 'orange';
      ctx.clearRect(0, 0, w, h);
      for (const p of projected.sort((a, b) => a.depth - b.depth)) {
        ctx.fillStyle = 'rgb(' + p.rgb.join(',') + ')';
        if (p.i < r.points.length) ctx.fillRect(p.x, p.y, 2.5 * devicePixelRatio, 2.5 * devicePixelRatio);
      }
      for (const p of projected)
        if (p.i >= r.points.length) {
          ctx.fillStyle = camera;
          ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
          ctx.font = 12 * devicePixelRatio + 'px sans-serif';
          ctx.fillText(String(1 + r.cameras[p.i - r.points.length].index), p.x + 6, p.y - 4);
        }
    }
    el.onpointerdown = (e) => el.setPointerCapture(e.pointerId);
    el.onpointermove = (e) => {
      if (el.hasPointerCapture(e.pointerId)) {
        yaw += e.movementX * 0.01;
        pitch += e.movementY * 0.01;
        draw();
      }
    };
    el.onwheel = (e) => {
      e.preventDefault();
      zoom = Math.min(40, Math.max(0.1, zoom * Math.exp(-e.deltaY * 0.001)));
      draw();
    };
    el.ondblclick = () => {
      yaw = 0;
      pitch = -0.42;
      zoom = 1.28;
      draw();
    };
    const obs = new ResizeObserver(draw);
    obs.observe(el);
    // Redraw with the new camera colour when the theme changes.
    const theme = new MutationObserver(draw);
    const host = el.closest('[data-theme]');
    if (host) theme.observe(host, { attributeFilter: ['data-theme'] });
    draw();
    return () => {
      obs.disconnect();
      theme.disconnect();
    };
  }, [r]);
  return <canvas aria-label="Mô hình điểm và camera" ref={canvas} />;
}
function Raster({ run, name, children }: { run: Run; name: string; children?: ReactNode }) {
  const grid = (name === 'ortho.png' && run.report.orthoGrid) || run.report.grid!;
  const [url, set] = useState('');
  const [pts, update] = useState<XY[]>([]);
  const [zoom, scale] = useState(1);
  useEffect(() => {
    const src = URL.createObjectURL(run.files.get(name)!);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [run, name]);
  const { area, distance } = metrics(
    pts.map(([x, y]) => [grid.left + x * grid.width * grid.gsd, grid.top - y * grid.height * grid.gsd]),
  );
  const range = name === 'dtm.png' ? run.report.dtmRange : run.report.dsmRange;
  return (
    <div className="fly-view">
      <div className="fly-viewbar" role="toolbar" aria-label="Công cụ xem và đo">
        {children}
        <button type="button" aria-label="Phóng to" onClick={() => scale(Math.min(8, zoom * 1.5))}>
          +
        </button>
        <button type="button" aria-label="Thu nhỏ" onClick={() => scale(Math.max(1, zoom / 1.5))}>
          −
        </button>
        <button type="button" disabled={!pts.length} onClick={() => update(pts.slice(0, -1))}>
          Lùi điểm
        </button>
        <button type="button" disabled={!pts.length} onClick={() => update([])}>
          Đo lại
        </button>
        <span>
          Đường đo {distance.toFixed(2)} m · Diện tích {area.toFixed(2)} m²
        </span>
        {name !== 'ortho.png' && range && (
          <span>Thang màu {range.map((v) => v.toFixed(2)).join(' – ')} m</span>
        )}
      </div>
      <div className="fly-raster">
        <div
          style={{ width: 100 * zoom + '%', position: 'relative' }}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            update([...pts, [(e.clientX - rect.x) / rect.width, (e.clientY - rect.y) / rect.height]]);
          }}
        >
          {url && <img alt={name} src={url} draggable={false} />}
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
            <polygon points={pts.map(([x, y]) => x * 1000 + ',' + y * 1000).join(' ')} />
            {pts.map(([x, y], i) => (
              <circle key={i} cx={x * 1000} cy={y * 1000} r={5} />
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
}

// One boundary per document so a renderer can be swapped in a single place.
export function ModelView({ run }: { run: Run }) {
  return (
    <div className="fly-view">
      <Scene r={run.report} />
      <small className="fly-hint">Kéo để xoay · Cuộn để thu phóng · Nhấp đúp để đặt lại · Ô màu là tâm chụp</small>
    </div>
  );
}
export function OrthoView({ run }: { run: Run }) {
  return <Raster run={run} name="ortho.png" />;
}
export function DemView({ run }: { run: Run }) {
  const layers = (['dsm.png', 'dtm.png'] as const).filter((f) => run.files.has(f));
  const [layer, choose] = useState<string>(layers[0]);
  return (
    <Raster key={layer} run={run} name={layer}>
      {layers.length > 1 &&
        layers.map((f) => (
          <button type="button" key={f} aria-pressed={layer === f} onClick={() => choose(f)}>
            {f === 'dsm.png' ? 'DSM' : 'DTM'}
          </button>
        ))}
    </Raster>
  );
}

export function Report({ run }: { run: Run }) {
  const r = run.report;
  return (
    <div className="fly-report">
      <h3>{r.status === 'rejected' ? 'Điểm kiểm không đạt' : 'Báo cáo xử lý'}</h3>
      {r.warnings.map((w, i) => (
        <p key={i}>{w}</p>
      ))}
      <dl>
        <dt>Căn ảnh</dt>
        <dd>
          Đã căn {r.registered}/{r.total} ảnh · {r.ties.toLocaleString('vi-VN')} điểm liên kết · {r.error.toFixed(3)} px
        </dd>
        {!!r.unregistered.length && (
          <>
            <dt>Không căn được</dt>
            <dd>Ảnh số {r.unregistered.map((i) => i + 1).join(', ')}</dd>
          </>
        )}
        <dt>Cấu hình</dt>
        <dd>
          {r.config.threads} luồng · {r.config.memoryMiB} MiB ·{' '}
          {r.config.alignmentPixels ? null : r.config.side + ' px · '}
          {r.seconds} giây
        </dd>
        {r.config.acceleration && (
          <>
            <dt>{r.resumed ? 'Dùng lại kết quả căn ảnh' : 'Bộ xử lý'}</dt>
            <dd>
              {String(r.config.acceleration.device)} · Tìm điểm bằng {String(r.config.acceleration.extraction)} · Ghép
              điểm bằng {String(r.config.acceleration.matching)}
              {r.config.acceleration.reason && <> · {String(r.config.acceleration.reason)}</>}
            </dd>
          </>
        )}
        <dt>Hệ tọa độ</dt>
        <dd>
          {r.fit.epsg && r.status === 'complete' ? 'EPSG:' + r.fit.epsg : 'Hệ tương đối'}
          {r.fit.height && ' · ' + r.fit.height}
        </dd>
        {r.fit.xy != null && (
          <>
            <dt>RMSE</dt>
            <dd>
              Ngang {r.fit.xy.toFixed(4)} m · đứng {r.fit.z?.toFixed(4)} m
            </dd>
          </>
        )}
        {r.fit.residuals?.map((m) => (
          <div key={m.id}>
            <dt>Điểm kiểm {m.id}</dt>
            <dd>{m.distance_m.toFixed(4)} m</dd>
          </div>
        ))}
        {!!r.fit.rejected?.length && (
          <>
            <dt>Mốc loại</dt>
            <dd>{r.fit.rejected.join(', ')}</dd>
          </>
        )}
        {!!r.dense && (
          <>
            <dt>Điểm dày</dt>
            <dd>
              {r.dense.toLocaleString('vi-VN')} điểm
              {r.densePairs
                ? ' · ' + r.densePairs + ' cặp ảnh' + (r.denseResumed ? ' · đã dùng lại' : '')
                : r.faces
                  ? ' · ' + r.faces + ' mặt'
                  : ''}
              {Array.isArray(r.denseEngines) && r.denseEngines.length > 0 && ' · ' + r.denseEngines.map(String).join(', ')}
            </dd>
          </>
        )}
        {(r.config.alignmentPixels || r.config.densePixels || r.config.orthoPixels) && (
          <>
            <dt>Cạnh ảnh</dt>
            <dd>
              {[
                r.config.alignmentPixels && 'Căn ảnh ' + r.config.alignmentPixels + ' px',
                r.config.densePixels && 'Điểm dày ' + r.config.densePixels + ' px',
                r.config.orthoPixels && 'Nguồn Ortho ' + r.config.orthoPixels + ' px',
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        )}
        {r.grid && (
          <>
            <dt>DEM{r.demResumed ? ' đã dùng lại' : ''}</dt>
            <dd>
              {r.grid.width} × {r.grid.height} · {r.grid.gsd.toFixed(3)} m/px · phủ {((r.coverage || 0) * 100).toFixed(1)}%
            </dd>
          </>
        )}
        {r.orthoGrid && (
          <>
            <dt>Ortho</dt>
            <dd>
              {r.orthoGrid.width} × {r.orthoGrid.height} · {r.orthoGrid.gsd.toFixed(3)} m/px
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

export function ExportPane({
  run,
  busy,
  start,
  done,
  publishWeb,
}: {
  run: Run;
  busy: boolean;
  start: () => void;
  done: (s: string) => void;
  publishWeb: StartWeb;
}) {
  const [publish, toggle] = useState(false);
  const r = run.report;
  const available =
    (run.local || (!native && run.webOrtho)) && r.status === 'complete' && r.files['ortho.tif'] && r.fit.epsg;
  // A result without a publishable ortho always shows its files.
  const s3 = publish && !!available;
  return (
    <div className="fly-export">
      <div className="fly-viewbar">
        {/* Switching away mid-publish would unmount the upload and its form. */}
        <button type="button" aria-pressed={!s3} onClick={() => toggle(false)} disabled={busy}>
          Tệp kết quả
        </button>
        {available && (
          <button type="button" aria-pressed={s3} onClick={() => toggle(true)} disabled={busy}>
            WebP và S3
          </button>
        )}
      </div>
      {s3 ? (
        <Publish run={run} publishWeb={publishWeb} busy={busy} start={start} done={done} />
      ) : (
        <div className="fly-form">
          <h3>Tệp kết quả</h3>
          {run.local && (
            <button type="button" onClick={() => native?.reveal()}>
              Mở thư mục kết quả
            </button>
          )}
          <div className="fly-files">
            {['report.json', ...Object.keys(r.files)].map((f) => (
              <button
                type="button"
                key={f}
                onClick={() => {
                  if (run.local) native?.exportFile(f).catch((e) => done(String(e)));
                  else downloadBlob(run.files.get(f)!, f);
                }}
              >
                ↓ {f}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
