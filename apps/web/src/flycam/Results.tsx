import proj4 from 'proj4';
import { useEffect, useRef, useState } from 'react';
import { downloadBlob } from '@openviet-framework/workbench';
import type { Result, Run } from './results';
import { native } from './desktop';
import { Publish, type StartWeb } from './Publish';
import { PointView } from './viewer/PointView';
import { RasterView } from './viewer/RasterView';
import { utmWkt } from './viewer/las';
import type { CloudReply, CloudRequest } from './viewer/cloud.worker';

// One boundary per document so a renderer can be swapped in a single place.
export function ModelView({ run }: { run: Run }) {
  return <PointView run={run} />;
}
export function OrthoView({ run, ...sources }: { run: Run } & import('./viewer/RasterView').Sources) {
  return <RasterView run={run} name="ortho" {...sources} />;
}
function TerrainExports({ run }: { run: Run }) {
  const { grid, fit, config } = run.report;
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const worker = useRef<Worker | undefined>(undefined);
  useEffect(() => () => worker.current?.terminate(), [run]);
  const dsm = run.files.get('dsm.tif'),
    dtm = run.files.get('dtm.tif');
  if (!grid || !fit.epsg || !dsm || !dtm) return null;
  const build = (classes: boolean) => {
    const w = (worker.current = new Worker(new URL('./ortho.worker.ts', import.meta.url), { type: 'module' }));
    setPending(true);
    setNote('Đang tính chiều cao…');
    const finish = (msg: string) => {
      w.terminate();
      setNote(msg);
      setPending(false);
    };
    w.onerror = () => finish('Không thể xử lý lớp cao độ.');
    w.onmessage = ({ data }) => {
      if (!data.file) return finish(data.error || 'Không đọc được dữ liệu.');
      downloadBlob(data.file, data.file.name);
      finish(data.file.name + ' · ' + data.engine);
    };
    w.postMessage({ kind: 'canopy', dsm, dtm, grid, epsg: fit.epsg, classes, gpu: config.gpuRequested });
  };
  const bounds = () => {
    const g = run.report.orthoGrid ?? grid,
      epsg = fit.epsg!;
    const project = proj4(
      '+proj=utm +zone=' + (epsg % 100) + (epsg >= 32700 ? ' +south' : '') + ' +datum=WGS84 +units=m',
    );
    const ring = [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ].map(([x, y]) => project.inverse([g.left + x * g.width * g.gsd, g.top - y * g.height * g.gsd]));
    const geo = {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { epsg, gsd: g.gsd, registered: run.report.registered },
    };
    downloadBlob(new Blob([JSON.stringify(geo)], { type: 'application/geo+json' }), 'extent.geojson');
  };
  return (
    <>
      <button disabled={pending} onClick={() => build(false)}>
        ↓ chm.tif
      </button>
      <button disabled={pending} onClick={() => build(true)}>
        ↓ classes.tif
      </button>
      <button onClick={bounds}>↓ Khung GIS</button>
      <small role="status">
        {note} CHM ước tính từ DSM trừ DTM. Lớp 2 ≤ 0,25 m, lớp 3 dưới 2 m, lớp 5 từ 2 m. Có thể gồm công trình.
      </small>
    </>
  );
}
export function DemView({ run }: { run: Run }) {
  const layers = (['dsm', 'dtm'] as const).filter((f) => run.files.has(f + '.png'));
  const [layer, choose] = useState(layers[0]);
  return (
    <RasterView key={layer} run={run} name={layer}>
      {layers.length > 1 &&
        layers.map((f) => (
          <button type="button" key={f} aria-pressed={layer === f} onClick={() => choose(f)}>
            {f.toUpperCase()}
          </button>
        ))}
    </RasterView>
  );
}

const STAGES: Record<string, string> = {
  inspect: 'Kiểm tra ảnh',
  features: 'Tìm điểm đặc trưng',
  matching: 'Ghép điểm',
  align: 'Căn ảnh',
  dense: 'Điểm dày',
  dem: 'DEM',
  ortho: 'Ortho',
  finalize: 'Hoàn tất',
};
const m3 = (v: number) => v.toFixed(3);
const rmse = (rows: { dx: number; dy: number; dz: number }[]) => {
  const n = Math.max(1, rows.length);
  return [
    Math.sqrt(rows.reduce((s, r) => s + r.dx ** 2 + r.dy ** 2, 0) / n),
    Math.sqrt(rows.reduce((s, r) => s + r.dz ** 2, 0) / n),
  ];
};
/** Stage times, marker and camera residuals of report.json (SPEC 116); old reports have none. */
function Tables({ r }: { r: Result }) {
  const total = r.stages?.reduce((s, x) => s + x.seconds, 0) ?? 0;
  const roles = [
    ['control', 'Mốc khống chế'],
    ['check', 'Điểm kiểm'],
  ] as const;
  return (
    <>
      {!!r.stages?.length && (
        <table aria-label="Thời gian từng bước">
          <caption>Thời gian từng bước</caption>
          <thead>
            <tr>
              <th>Bước</th>
              <th>Giây</th>
              <th>Tỉ trọng</th>
            </tr>
          </thead>
          <tbody>
            {r.stages.map((x, i) => (
              <tr key={i}>
                <td>{STAGES[x.name] ?? x.name}</td>
                <td>{x.seconds.toFixed(1)}</td>
                <td>{total ? ((100 * x.seconds) / total).toFixed(1) + '%' : '-'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Tổng</th>
              <td>{total.toFixed(1)}</td>
              <td>{r.seconds} giây cả lần chạy</td>
            </tr>
          </tfoot>
        </table>
      )}
      <CheckMap report={r} />
      {!!r.fit.markers?.length && (
        <table aria-label="Sai số mốc">
          <caption>Sai số mốc (m, trong hệ của kết quả)</caption>
          <thead>
            <tr>
              <th>Mốc</th>
              <th>Vai trò</th>
              <th>dX</th>
              <th>dY</th>
              <th>dZ</th>
              <th>Ngang</th>
              <th>Số tia</th>
            </tr>
          </thead>
          <tbody>
            {r.fit.markers.map((x) => (
              <tr key={x.id}>
                <td>{x.id}</td>
                <td>{x.role === 'check' ? 'Điểm kiểm' : 'Khống chế'}</td>
                <td>{m3(x.dx)}</td>
                <td>{m3(x.dy)}</td>
                <td>{m3(x.dz)}</td>
                <td>{m3(Math.hypot(x.dx, x.dy))}</td>
                <td>{x.rays}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            {roles.map(([role, label]) => {
              const rows = r.fit.markers!.filter((x) => x.role === role);
              if (!rows.length) return null;
              const [xy, z] = rmse(rows);
              return (
                <tr key={role}>
                  <th colSpan={2}>
                    RMSE {label.toLowerCase()} ({rows.length})
                  </th>
                  <td colSpan={3}>đứng {m3(z)}</td>
                  <td colSpan={2}>ngang {m3(xy)}</td>
                </tr>
              );
            })}
          </tfoot>
        </table>
      )}
      {!!r.fit.cameras?.length && (
        <details>
          <summary>
            Sai số tâm chụp so với GPS ({r.fit.cameras.length} ảnh) · RMSE ngang {m3(rmse(r.fit.cameras)[0])} m · đứng{' '}
            {m3(rmse(r.fit.cameras)[1])} m
          </summary>
          <table aria-label="Sai số tâm chụp">
            <thead>
              <tr>
                <th>Ảnh</th>
                <th>dX</th>
                <th>dY</th>
                <th>dZ</th>
              </tr>
            </thead>
            <tbody>
              {r.fit.cameras.map((x) => (
                <tr key={x.index}>
                  <td>{x.index + 1}</td>
                  <td>{m3(x.dx)}</td>
                  <td>{m3(x.dy)}</td>
                  <td>{m3(x.dz)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
const FOCAL = { user: 'người dùng nhập', exif: 'EXIF tiêu cự 35 mm', estimated: 'ước tính' };
const PAIRING = { sequence: 'ảnh liên tiếp', gps: 'gần nhau theo GPS', all: 'mọi cặp' };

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
        {(r.config.focalSource || r.config.pairing) && (
          <>
            <dt>Khởi tạo</dt>
            <dd>
              {[
                r.config.focalSource && 'Tiêu cự theo ' + FOCAL[r.config.focalSource],
                r.config.pairing && 'Chọn cặp ' + PAIRING[r.config.pairing],
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        )}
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
        {r.config.calibration !== undefined && (
          <>
            <dt>{r.config.rtkBundle ? 'Bình sai RTK' : 'Hiệu chuẩn bổ sung'}</dt>
            <dd>
              {r.config.calibration
                ? Number(r.config.calibration.before).toFixed(3) +
                  ' → ' +
                  Number(r.config.calibration.after).toFixed(3) +
                  (r.config.rtkBundle ? ' px · sai số chiếu lại' : ' px · nhóm kiểm tra')
                : 'Giữ nghiệm ban đầu'}
            </dd>
          </>
        )}
        {r.config.riskFraction != null && (
          <>
            <dt>Cần kiểm tra</dt>
            <dd>{(100 * r.config.riskFraction).toFixed(1)}% ô · xem lớp Rủi ro hình học</dd>
          </>
        )}
        {!!r.config.deformation?.samples && (
          <>
            <dt>Biến dạng phép chiếu</dt>
            <dd title="Tỷ số diện tích so với mặt phẳng ngang. Mẫu co dưới 0,5 lần hoặc giãn trên 1,5 lần. Không phải sai số đo mốc.">
              {r.config.deformation.folds} đảo chiều · {r.config.deformation.compressed} co ·{' '}
              {r.config.deformation.stretched} giãn / {r.config.deformation.samples.toLocaleString('vi-VN')} mẫu
            </dd>
          </>
        )}
        {!!r.config.spillBytes && (
          <>
            <dt>Bộ đệm tạm OPFS</dt>
            <dd>{Math.round(r.config.spillBytes / 1048576)} MiB</dd>
          </>
        )}
        {r.config.atlas && (
          <>
            <dt>Phân tích vùng chồng</dt>
            <dd>
              {r.config.atlas.gpuViews
                ? 'WebGPU · ' +
                  r.config.atlas.gpuViews +
                  ' ảnh · đỉnh bộ đệm ' +
                  (r.config.atlas.bufferBytes / 1048576).toFixed(1) +
                  ' MiB'
                : 'CPU'}
              {r.config.orthoAlgorithm === 11 ||
              r.config.orthoAlgorithm === 12 ||
              r.config.orthoAlgorithm === 13 ||
              r.config.orthoAlgorithm === 16 ||
              r.config.orthoAlgorithm === 17 ||
              r.config.orthoAlgorithm === 18
                ? ' · đường nối 2D'
                : ''}
            </dd>
          </>
        )}
        {!!r.config.extraction && (
          <>
            <dt>Ngân sách xử lý</dt>
            <dd>
              Tìm điểm {r.config.extraction} luồng · tối đa {r.config.threads} luồng · {r.config.memoryMiB / 1024} GiB
            </dd>
          </>
        )}
        {!!r.consistency?.tested && (
          <>
            <dt>Chênh cao giữa cặp ảnh</dt>
            <dd>
              {((100 * r.consistency.outliers) / r.consistency.tested).toFixed(1)}% vượt ngưỡng ·{' '}
              {r.consistency.tested.toLocaleString('vi-VN')} mẫu
            </dd>
          </>
        )}
        {r.conflicts && Number.isSafeInteger(r.conflicts.kept) && Number.isSafeInteger(r.conflicts.missing) && (
          <>
            <dt>Ô bất đồng cao độ</dt>
            <dd>
              {r.conflicts.kept.toLocaleString('vi-VN')} ô có lân cận xác nhận ·{' '}
              {r.conflicts.missing.toLocaleString('vi-VN')} ô loại trước lọc và nội suy
            </dd>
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
              {Array.isArray(r.denseEngines) &&
                r.denseEngines.length > 0 &&
                ' · ' + r.denseEngines.map(String).join(', ')}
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
              {r.grid.width} × {r.grid.height} · {r.grid.gsd.toFixed(3)} m/px · phủ{' '}
              {((r.coverage || 0) * 100).toFixed(1)}%
              {r.observed != null && (
                <small>
                  {' '}
                  · Ô có điểm đo trên lưới gốc {(100 * r.observed).toFixed(1)}% · Bổ sung {r.extraPairs ?? 0} cặp cho
                  DSM
                </small>
              )}
            </dd>
          </>
        )}
        {r.orthoGrid && (
          <>
            <dt>Ortho</dt>
            <dd>
              {r.orthoGrid.width} × {r.orthoGrid.height} ·{' '}
              {(r.orthoGrid.gsd * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} cm/px
            </dd>
          </>
        )}
      </dl>
      <Tables r={r} />
    </div>
  );
}

/** cloud.las (LAS 1.4, PDRF 7) converted from cloud.ply in a worker, on demand. */
function LasExport({ run, done }: { run: Run; done: (s: string) => void }) {
  const [state, set] = useState('');
  const file = run.report.files['cloud.ply'] && !run.local && run.files.get('cloud.ply');
  if (!file) return null;
  const epsg = run.report.status === 'complete' ? run.report.fit.epsg : undefined;
  return (
    <>
      <button
        type="button"
        disabled={!!state}
        onClick={() => {
          const worker = new Worker(new URL('./viewer/cloud.worker.ts', import.meta.url), { type: 'module' });
          set('0%');
          worker.onmessage = ({ data }: MessageEvent<CloudReply>) => {
            if (data.type === 'progress') return set(Math.floor((100 * data.done) / data.count) + '%');
            worker.terminate();
            set('');
            if (data.type === 'las') downloadBlob(data.blob, 'cloud.las');
            else if (data.type === 'error') done('Không xuất được cloud.las: ' + data.message);
          };
          worker.onerror = (e) => (
            worker.terminate(),
            set(''),
            done('Không xuất được cloud.las: ' + (e.message || 'không chạy được luồng nền'))
          );
          worker.postMessage({ type: 'las', file, epsg } satisfies CloudRequest);
        }}
      >
        ↓ cloud.las{state && ` (đang chuyển ${state})`}
      </button>
      {!utmWkt(epsg) && (
        <small>
          {epsg
            ? `LAS không kèm WKT vì EPSG:${epsg} không phải WGS 84 / UTM.`
            : 'Kết quả tương đối: LAS không có hệ tọa độ.'}
        </small>
      )}
    </>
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
            {!native && <TerrainExports key={r.id} run={run} />}
            <LasExport run={run} done={done} />
          </div>
        </div>
      )}
    </div>
  );
}

function CheckMap({ report }: { report: Result }) {
  const points = report.fit.markers?.filter(
    (m) => m.role === 'check' && Number.isFinite(m.east) && Number.isFinite(m.north),
  );
  if (!points?.length) return null;
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity,
    maxXY = 0.001;
  for (const m of points) {
    left = Math.min(left, m.east!);
    right = Math.max(right, m.east!);
    top = Math.max(top, m.north!);
    bottom = Math.min(bottom, m.north!);
    maxXY = Math.max(maxXY, Math.hypot(m.dx, m.dy));
  }
  const scale = Math.min(238 / Math.max(1, right - left), 126 / Math.max(1, top - bottom)),
    gain = 26 / maxXY;
  return (
    <details open>
      <summary>Sai số tại mốc kiểm độc lập</summary>
      <svg role="img" aria-label="Bản đồ sai số mốc kiểm, hướng Bắc lên trên" width="100%" viewBox="0 0 320 204">
        {points.map((m, i) => {
          const x = 160 + (m.east! - left - (right - left) / 2) * scale,
            y = 102 + (top - m.north! - (top - bottom) / 2) * scale;
          const ex = x + m.dx * gain,
            ey = y - m.dy * gain;
          return (
            <g key={i}>
              <title>
                {m.id} · XY {(Math.hypot(m.dx, m.dy) * 100).toFixed(1)} cm · Z {(m.dz * 100).toFixed(1)} cm
              </title>
              <line x1={x} y1={y} x2={ex} y2={ey} stroke="currentColor" strokeWidth="1.5" />
              <circle cx={x} cy={y} r="4" fill={m.dz > 0 ? '#dc6710' : m.dz < 0 ? '#158cbf' : '#777'} />
              <circle cx={ex} cy={ey} r="2" fill="currentColor" />
              <text x={x} y={y - 8} textAnchor="middle" fontSize="10" fill="currentColor">
                {m.id.slice(0, 12)}
              </text>
            </g>
          );
        })}
        <path d="M3 196v6 M3 199h26 M29 196v6" stroke="currentColor" />
      </svg>
      <small>
        Bắc ↑ · Từ chấm màu tới chấm nhỏ là lệch XY phóng đại, đoạn mẫu ứng với {(maxXY * 100).toFixed(1)} cm. Cam cao,
        xanh thấp, xám đúng cao độ.
      </small>
    </details>
  );
}
