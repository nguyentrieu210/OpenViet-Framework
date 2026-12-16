import { useState, useRef, useEffect } from 'react';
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
      ctx.clearRect(0, 0, w, h);
      for (const p of projected.sort((a, b) => a.depth - b.depth)) {
        ctx.fillStyle = 'rgb(' + p.rgb.join(',') + ')';
        if (p.i < r.points.length) ctx.fillRect(p.x, p.y, 2.5 * devicePixelRatio, 2.5 * devicePixelRatio);
      }
      for (const p of projected)
        if (p.i >= r.points.length) {
          ctx.fillStyle = '#ffd26e';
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
    draw();
    return () => obs.disconnect();
  }, [r]);
  return <canvas aria-label="Mô hình điểm và camera" ref={canvas} />;
}
function Raster({ run, name }: { run: Run; name: string }) {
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
    <>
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
            <polygon
              points={pts.map(([x, y]) => x * 1000 + ',' + y * 1000).join(' ')}
              fill="#20aaff44"
              stroke="white"
              strokeWidth="2"
            />
            {pts.map(([x, y], i) => (
              <circle key={i} cx={x * 1000} cy={y * 1000} r={5} fill="#ffc251" />
            ))}
          </svg>
        </div>
      </div>
      <div className="fly-actions">
        <button onClick={() => scale(Math.min(8, zoom * 1.5))}>+</button>
        <button onClick={() => scale(Math.max(1, zoom / 1.5))}>−</button>
        <span>
          Đường đo {distance.toFixed(2)} m · Diện tích {area.toFixed(2)} m²
        </span>
        <button onClick={() => update(pts.slice(0, -1))}>Lùi điểm</button>
        <button onClick={() => update([])}>Đo lại</button>
        {name !== 'ortho.png' && range && (
          <span>Thang màu {range.map((v) => v.toFixed(2)).join(' – ')} m</span>
        )}
      </div>
    </>
  );
}
export function Results({
  stage,
  publishWeb,
  run,
  busy,
  start,
  done,
}: {
  stage: number;
  publishWeb: StartWeb;
  run: Run;
  busy: boolean;
  start: () => void;
  done: (s: string) => void;
}) {
  const [view, select] = useState(
    stage >= 4 && run.files.has('ortho.png')
      ? 'ortho.png'
      : stage >= 3 && run.files.has('dsm.png')
        ? 'dsm.png'
        : stage >= 3 && run.files.has('dtm.png')
          ? 'dtm.png'
          : '3d',
  );
  const [publish, toggle] = useState(false);
  const r = run.report;
  const labels: Record<string, string> = {
    'ortho.png': 'Bình đồ',
    'dsm.png': 'Bề mặt',
    'dtm.png': 'Địa hình',
  };
  const downloads = (
    <>
      <h3>Tệp kết quả</h3>
      {run.local && <button onClick={() => native?.reveal()}>Mở thư mục kết quả</button>}
      {['report.json', ...Object.keys(r.files)].map((f) => (
        <button
          key={f}
          onClick={() => {
            if (run.local) native?.exportFile(f).catch((e) => done(String(e)));
            else downloadBlob(run.files.get(f)!, f);
          }}
        >
          ↓ {f}
        </button>
      ))}
    </>
  );
  const available =
    (run.local || (!native && run.webOrtho)) && r.status === 'complete' && r.files['ortho.tif'] && r.fit.epsg;
  return (
    <div className="fly-result">
      <div className="fly-view">
        <div className="fly-actions">
          <button aria-pressed={view === '3d'} onClick={() => select('3d')}>
            Đám mây 3D
          </button>
          {Object.entries(labels)
            .filter(([key]) => run.files.has(key))
            .map(([key, label]) => (
              <button key={key} aria-pressed={view === key} onClick={() => select(key)}>
                {label}
              </button>
            ))}
          {available && (
            <button onClick={() => toggle(!publish)} disabled={busy}>
              {publish ? 'Báo cáo' : 'WebP và S3'}
            </button>
          )}
        </div>
        {view === '3d' ? (
          <>
            <Scene r={r} />
            <small>Kéo để xoay · Cuộn để thu phóng · Nhấp đúp để đặt lại · Ô vàng là tâm chụp</small>
          </>
        ) : (
          <Raster key={view} name={view} run={run} />
        )}
      </div>
      {publish ? (
        <Publish run={run} publishWeb={publishWeb} busy={busy} start={start} done={done} />
      ) : (
        <div className="fly-form">
          {stage === 5 && downloads}
          <h3>{r.status === 'rejected' ? 'Điểm kiểm không đạt' : 'Báo cáo xử lý'}</h3>
          {r.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
          <strong>
            Đã căn {r.registered}/{r.total} ảnh
          </strong>
          <span>
            {r.ties.toLocaleString('vi-VN')} điểm liên kết · {r.error.toFixed(3)} px
          </span>
          {!!r.unregistered.length && (
            <p>Ảnh không căn được (số thứ tự) {r.unregistered.map((i) => i + 1).join(', ')}</p>
          )}
          <span>
            {r.config.threads} luồng · {r.config.memoryMiB} MiB ·{' '}
            {r.config.alignmentPixels ? null : r.config.side + ' px · '}
            {r.seconds} giây
          </span>
          {r.config.acceleration && (
            <>
              <strong>
                {r.resumed ? 'Dùng lại kết quả căn ảnh' : 'Căn ảnh'} · {String(r.config.acceleration.device)}
              </strong>
              <span>
                Tìm điểm bằng {String(r.config.acceleration.extraction)} · Ghép điểm bằng{' '}
                {String(r.config.acceleration.matching)}
              </span>
              {r.config.acceleration.reason && <span>{String(r.config.acceleration.reason)}</span>}
            </>
          )}
          <strong>{r.fit.epsg && r.status === 'complete' ? 'EPSG:' + r.fit.epsg : 'Hệ tương đối'}</strong>
          {r.fit.height && <span>{r.fit.height}</span>}
          {r.fit.xy != null && (
            <span>
              RMSE ngang {r.fit.xy.toFixed(4)} m · đứng {r.fit.z?.toFixed(4)} m
            </span>
          )}
          {r.fit.residuals?.map((m) => (
            <span key={m.id}>
              Điểm kiểm {m.id} · {m.distance_m.toFixed(4)} m
            </span>
          ))}
          {!!r.fit.rejected?.length && <span>Mốc loại {r.fit.rejected.join(', ')}</span>}
          {Array.isArray(r.denseEngines) && r.denseEngines.length > 0 && (
            <span>Dựng dày · {r.denseEngines.map(String).join(', ')}</span>
          )}
          {!!r.dense && (
            <span>
              {r.dense.toLocaleString('vi-VN')} điểm dày{' '}
              {r.densePairs
                ? '· ' + r.densePairs + ' cặp ảnh' + (r.denseResumed ? ' · đã dùng lại' : '')
                : r.faces
                  ? '· ' + r.faces + ' mặt'
                  : ''}
            </span>
          )}
          {r.config.alignmentPixels && <span>Căn ảnh · {r.config.alignmentPixels} px</span>}
          {r.config.densePixels && <span>Điểm dày · {r.config.densePixels} px</span>}
          {r.config.orthoPixels && <span>Ảnh nguồn Ortho · {r.config.orthoPixels} px</span>}
          {r.orthoGrid && (
            <span>
              Ortho · {r.orthoGrid.width} × {r.orthoGrid.height} · {r.orthoGrid.gsd.toFixed(3)} m/px
            </span>
          )}
          {r.grid && (
            <span>
              DEM{r.demResumed ? ' đã dùng lại' : ''} · {r.grid.width} × {r.grid.height} ·{' '}
              {r.grid.gsd.toFixed(3)} m/px · phủ {((r.coverage || 0) * 100).toFixed(1)}%
            </span>
          )}
          {stage !== 5 && downloads}
        </div>
      )}
    </div>
  );
}
