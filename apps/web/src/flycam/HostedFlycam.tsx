import { MapArchive } from './Publish';
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@arco-design/web-react';
import { IconLocation } from '@arco-design/web-react/icon';
import { Recovery, volume } from './SavedFlights';
import { begin, exclusive, relink, reopen, type Phase, type Job } from './recovery';
import {
  canChoose,
  changedDuring,
  choose,
  dropped,
  grant,
  isStandIn,
  linked,
  match,
  Missing,
  originals,
  standIn,
  type Found,
  type Picked,
} from './handles';
import { useIdentity, downloadBlob, WorkbenchContext } from '@openviet-framework/workbench';
import '@openviet-framework/workbench/gis/desktop.css';
import {
  orderedFlight,
  readiness,
  friendlyError,
  hash,
  inspectPhotos,
  photoName,
  photoPoints,
  photoStatus,
  type Photo,
} from './photos';
import { native, type Progress } from './desktop';
import {
  machine,
  presets,
  defaults,
  filesByName,
  openProject,
  saveProject,
  type Params,
  type Profile,
  type Snapshot,
} from './project';
import { BasicSettings, QualitySelect, Settings, type Stage } from './Settings';
import { quickOff } from './quick';
import { changedParts, original, type Quality } from './quality';
import { Survey } from './Survey';
import { DemView, ExportPane, ModelView, OrthoView, Report } from './Results';
import { dropOrtho, parseResult, type Run } from './results';
import type { Marker } from './survey';
import { PhotoPane, Tree, photoWorker, type Tone, type TreeNode } from './Workspace';
import { Reference } from './Reference';
import { FlySpace, useFlySpace, type Pane } from './FlySpace';
import { Dialog, Menubar, Toolbar, useCommands, type Action } from './Chrome';
import notices from './wasm-notices.txt?url';
import './flycam.css';

const SurveyReport = lazy(() => import('./SurveyReport'));

function FlightProgress({ profile, state, cancel }: { profile: Profile; state: Progress; cancel: () => void }) {
  const percent = Math.max(0, Math.min(100, Math.floor(state.percent)));
  const [compact, collapse] = useState(false);
  const [began] = useState(() => performance.now());
  const start = useRef({ at: performance.now(), percent });
  const previous = useRef(percent);
  useEffect(() => {
    // A restored checkpoint can jump from 1 to 86. Never extrapolate that jump.
    if (percent < previous.current || percent - previous.current > 10 || percent === 86)
      start.current = { at: performance.now(), percent };
    previous.current = percent;
  }, [percent]);
  const [tick, set] = useState(performance.now());
  useEffect(() => {
    const id = setInterval(() => set(performance.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, (tick - start.current.at) / 1000),
    advance = percent - start.current.percent,
    eta = advance > 1 && percent < 98 && seconds > 10 ? Math.ceil((seconds * (100 - percent)) / advance / 60) : 0;
  const { threads, ram } = machine(profile);
  const m = state.meter;
  const gpu = !m?.gpu ? 'Đã tắt' : m.adapter === 'lost' ? 'Mất thiết bị' :
    m.adapter === 'software' ? 'Mô phỏng · dùng CPU' : m.submits ? 'WebGPU' : m.adapter ? 'Sẵn sàng' : 'Dùng CPU';
  const [pageMiB, setPageMiB] = useState<number>();
  useEffect(() => {
    const perf = performance as Performance & { measureUserAgentSpecificMemory?: () => Promise<{bytes:number}> };
    if (!globalThis.crossOriginIsolated || !perf.measureUserAgentSpecificMemory) return;
    let closed = false;
    let next: number | undefined;
    const measure = async () => {
      try {
        const result = await perf.measureUserAgentSpecificMemory!();
        if (closed) return;
        setPageMiB(Math.round(result.bytes / 1048576));
        next = window.setTimeout(measure, 10000);
      } catch { /* Permission policy or unsupported renderer. Keep the heap sample. */ }
    };
    void measure();
    return () => { closed = true; window.clearTimeout(next); };
  }, []);
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  const label =
    'Ngân sách ' +
    threads +
    ' luồng · ' +
    ram +
    ' GiB · ' +
    (profile.accelerator === 'cpu' ? 'CPU' : 'GPU tự động') +
    (heap ? ' · JS ' + Math.round(heap / 1048576) + ' MiB' : '');
  const elapsed = Math.floor((tick - began) / 1000);
  const clock = [Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60]
    .map((n) => String(n).padStart(2, '0')).join(':');
  return (
    <section role="dialog" aria-label="Tiến độ xử lý" className="fly-progress" data-compact={compact}>
      <header>
        <strong title={state.label}>{compact ? percent + '% · ' + state.label : 'Tiến độ xử lý'}</strong>
        <button type="button" aria-expanded={!compact} onClick={() => collapse(!compact)}>
          {compact ? 'Mở rộng' : 'Thu gọn'}
        </button>
      </header>
      {!compact && (
        <>
          <div className="fly-stage"><span>{state.label}</span><b>{percent}%</b></div>
          <progress aria-label="Tiến độ tác vụ" max={100} value={percent} />
          {m && <div className="fly-meter" aria-label="Tài nguyên bước hiện tại">
            <span title="Số worker đang có việc trên tổng số worker được phép">CPU · tác vụ <b>{m.busy}/{m.limit}</b></span>
            <span>{pageMiB != null ? 'RAM trang' : 'Heap JS'} <b>{pageMiB != null ? pageMiB + ' MiB' : heap ? Math.round(heap / 1048576) + ' MiB' : '—'}</b></span>
            <span>GPU <b>{gpu}</b></span>
            <details>
              <summary>Chi tiết tài nguyên</summary>
              <div>Worker có việc {m.busy}/{m.limit} · Rayon {m.isolated ? m.rayon : 'Không cô lập'}</div>
              <div>WASM {(m.bytes / 1048576).toFixed(1)} MiB · GPU {m.submits} lượt gửi ở bước này</div>
              <small>{label}</small>
            </details>
          </div>}
          <div className="fly-clock">
            <span>Đã chạy <b>{clock}</b></span>
            {eta > 0 && <span>Còn khoảng {eta} phút</span>}
          </div>
          <footer>
            <small>{state.label.startsWith('WebSfM') ? 'Giữ tab mở trong khi xử lý' : ''}</small>
            <button type="button" onClick={cancel}>Dừng tác vụ</button>
          </footer>
        </>
      )}
    </section>
  );
}

function Preview({
  photo,
  marks,
  index,
  place,
  tools,
}: {
  photo: Photo;
  marks: Marker[];
  index: number;
  place?: (x: number, y: number) => void;
  tools: ReactNode;
}) {
  const { file, position } = photo;
  // SPEC 117 FR-1173: a finished autosave opened without its originals shows the saved thumbnail.
  const away = isStandIn(file);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [pixels, setPixels] = useState('');
  const [dims, size] = useState([1, 1]);
  const [zoom, scale] = useState(1);
  useEffect(() => {
    if (photo.link) {
      setUrl(photo.link.url);
      return;
    }
    const blob = away ? photo.thumb : file;
    // No thumbnail: drop the previous photo's URL, which its cleanup has revoked.
    if (!blob) return setUrl('');
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file, photo.link, away, photo.thumb]);
  return (
    <figure className="fly-view">
      <div className="fly-viewbar" role="toolbar" aria-label="Công cụ xem ảnh">
        {tools}
        <button type="button" aria-label="Phóng to ảnh" onClick={() => scale(Math.min(8, zoom * 2))}>
          +
        </button>
        <button type="button" aria-label="Thu nhỏ ảnh" onClick={() => scale(Math.max(1, zoom / 2))}>
          −
        </button>
      </div>
      <div className="ov-fly-image" data-zoom={zoom > 1} data-place={!!place}>
        <div className="fly-frame" style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
          {away
            ? url && <img alt={photoName(photo)} src={url} />
            : failed
              ? 'Không xem được ảnh này.'
              : url && (
                  <img
                    alt={photoName(photo)}
                    src={url}
                    onClick={(e) => {
                      if (!place) return;
                      const r = e.currentTarget.getBoundingClientRect(),
                        s = Math.min(r.width / dims[0], r.height / dims[1]);
                      const x = (e.clientX - r.left - r.width / 2) / s + dims[0] / 2,
                        y = (e.clientY - r.top - r.height / 2) / s + dims[1] / 2;
                      if (x >= 0 && x < dims[0] && y >= 0 && y < dims[1]) place(x, y);
                    }}
                    onError={() => setFailed(true)}
                    onLoad={({ currentTarget }) => {
                      size([currentTarget.naturalWidth, currentTarget.naturalHeight]);
                      setPixels(currentTarget.naturalWidth + ' × ' + currentTarget.naturalHeight + ' px');
                    }}
                  />
                )}
          {!failed && !away && (
            <svg aria-hidden="true" viewBox={'0 0 ' + dims.join(' ')}>
              {marks.map((m) => {
                const v = m.observations.find(([i]) => i === index);
                if (!v) return null;
                const a = dims[0] / 100;
                return (
                  <g
                    key={m.id}
                    transform={'translate(' + v[1] + ',' + v[2] + ')'}
                    data-role={m.role}
                    strokeWidth={a / 6}
                  >
                    <circle r={a * 0.65} />
                    <text x={a} fontSize={2 * a} paintOrder="stroke">
                      {m.id}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>
      <figcaption>
        <strong>{photoName(photo)}</strong>
        {photo.duplicateOf != null && <small>Trùng ảnh số {photo.duplicateOf + 1} · bỏ qua khi xử lý</small>}
        {away && (
          <small>Ảnh gốc chưa đọc được · Cho phép đọc ảnh gốc hoặc Chọn lại thư mục ảnh để xem đủ và đặt mốc</small>
        )}
        <span>
          {[
            photo.camera,
            photo.captured,
            pixels,
            ((photo.link?.size ?? (away ? (photo.ref?.size ?? 0) : file.size)) / 1024 ** 2).toLocaleString('vi-VN', {
              maximumFractionDigits: 2,
            }) + ' MiB',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <span>
          <IconLocation />{' '}
          {position
            ? 'Vĩ độ ' +
              position.latitude.toFixed(7) +
              ' · Kinh độ ' +
              position.longitude.toFixed(7) +
              (position.altitude == null ? '' : ' · Độ cao ' + position.altitude.toFixed(1) + ' m')
            : photo.error || 'Không có tọa độ GPS trong EXIF'}
        </span>
      </figcaption>
    </figure>
  );
}

// Per-step settings for dense cloud, DEM and orthomosaic, reusing the step quality fields.
function QualityStep({
  field,
  run,
  quality,
  off,
  busy,
  onRun,
  onClose,
}: {
  field: Stage;
  run: Run;
  quality: Quality;
  off: string;
  busy: boolean;
  onRun: (q: Quality) => void;
  onClose: () => void;
}) {
  const [choice, choose] = useState(quality);
  const r = run.report;
  // SPEC 118 FR-1181: Ortho options scale the native photo cell, absent before SPEC 118.
  const spacing =
    field === 'ortho' ? r.config.nativeGsd : r.grid ? r.grid.gsd / (r.config.quality?.dem ?? 1) : r.denseGsd;
  const title = { dense: 'Dựng điểm dày', dem: 'Tạo DEM', ortho: 'Tạo Ortho' }[field];
  const info = {
    dense: 'Dùng ảnh gốc và vị trí máy ảnh đã căn.',
    dem: 'Dùng lại điểm dày để tạo DSM và DTM ước tính.',
    ortho: 'Chiếu ảnh lên DEM đã tạo. Có thể chọn kích thước ô riêng.',
  }[field];
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Đóng</Button>
          <Button type="primary" data-autofocus disabled={busy || !!off} onClick={() => onRun(choice)}>
            {title}
          </Button>
        </>
      }
    >
      <p>{info}</p>
      {native ? null : (
        <fieldset disabled={busy || !!off} className="fly-pane">
          <div className="fly-form">
            <QualitySelect field={field} quality={choice} change={choose} spacing={spacing} />
            {field === 'ortho' && (
              <>
                <label className="fly-check">
                  <input
                    type="checkbox"
                    checked={!!choice.detailed}
                    onChange={(e) => choose({ ...choice, detailed: e.target.checked })}
                  />
                  Ghép ưu tiên chi tiết (thử nghiệm)
                </label>
                <label className="fly-check">
                  <input
                    type="checkbox"
                    checked={!choice.detailed && choice.precision !== false}
                    disabled={!!choice.detailed}
                    onChange={(e) => choose({ ...choice, precision: e.target.checked })}
                  />
                  Tối ưu đường nối 2D và cân màu
                </label>
                <small>Có thể làm đường nối rõ hơn. Tắt để giữ chuyển màu mềm.</small>
              </>
            )}
          </div>
        </fieldset>
      )}
      {off && <p className="fly-why">{off}</p>}
    </Dialog>
  );
}

type Props = { onThree?: (files: File[]) => void; active: boolean; onCloud?: () => void; onMap?: (file: File) => void };
export default function HostedFlycam(props: Props) {
  return props.onCloud ? <AccountFlycam {...props} /> : <Workspace {...props} owner="standalone" />;
}
function AccountFlycam(props: Props) {
  const { principal, serverUrl } = useIdentity();
  if (!principal) return null;
  const owner = JSON.stringify([serverUrl, principal.tenant_id, principal.user_id]);
  return <Workspace key={owner} {...props} owner={owner} />;
}
type Log = { time: string; text: string };
function Workspace({ active, onCloud, onMap, onThree, owner }: Props & { owner: string }) {
  const workbench = useContext(WorkbenchContext);
  const checkpoint = useRef<Job | undefined>(undefined);
  // SPEC 118 T039: the report id of the run whose result the checkpoint's autosave holds.
  const stored = useRef<string | undefined>(undefined);
  const [autoSave, setAutoSave] = useState(!native);
  // SPEC 117 FR-1172, FR-1174: photo bytes are copied only when asked.
  const [copy, setCopy] = useState(false),
    [bundle, setBundle] = useState(false);
  // SPEC 117 FR-1173: what a saved run or project needs before it can read its photos.
  // What failed for want of its photos: the project to open, Lưu dự án, or the run with its job and quality.
  const [need, setNeed] = useState<{
    e: Missing;
    files?: File[];
    save?: true;
    launch?: Phase;
    job?: Job;
    choice?: Quality;
  }>();
  const [pending, setPending] = useState<Phase>();
  const input = useRef<HTMLInputElement>(null),
    directory = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    again = useRef<HTMLInputElement>(null),
    output = useRef<HTMLInputElement>(null),
    title = useRef<HTMLInputElement>(null);
  const batch = useRef(0);
  const [showReport, review] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selected, select] = useState(0),
    [mark, chooseMark] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [filter, filterBy] = useState('Tất cả');
  const [notice, setNotice] = useState(''),
    [over, drag] = useState(false);
  const [log, setLog] = useState<Log[]>([]);
  const [picker, setPicker] = useState(false);
  const [basic, setBasic] = useState(false);
  const [storage, setStorage] = useState({ autoSave, copy, bundle });
  function configure(simple: boolean) {
    setStorage({ autoSave, copy, bundle });
    setBasic(simple);
    setDialog('align');
  }
  const [dialog, setDialog] = useState<'align' | Stage>();
  const [params, setParams] = useState<Params>(defaults);
  const [snapshot, save] = useState<Snapshot>();
  const browserModel = useRef<import('./browser').Model | undefined>(undefined);
  const stop = useRef<AbortController | undefined>(undefined);
  const [run, result] = useState<Run>();
  const [state, progress] = useState<Progress>();
  const [processing, executing] = useState(false);
  const busy = !!state;
  const check = readiness(photos);
  const needGPS = params.ref.mode === 'gps' && !check.gps;
  const blocked = check.missing > 0 || needGPS;
  const [working, setWorking] = useState(0);
  const [fault, setFault] = useState(0);
  const mapped = !!run?.report.fit.epsg && run.report.status === 'complete';
  const dem = run?.files.has('dsm.png') || run?.files.has('dtm.png');
  const ortho = run?.files.has('ortho.png');
  const products = [run && 'model', dem && 'dem', ortho && 'ortho'].filter(Boolean) as Pane[];
  const space = useFlySpace(products);
  const workflow = native
    ? ['Chọn ảnh', 'Căn ảnh', 'Tạo DEM', 'Tạo Ortho', 'Xuất']
    : ['Chọn ảnh', 'Căn ảnh', 'Điểm dày', 'Tạo DEM', 'Tạo Ortho', 'Xuất'];
  const stepOf = (key: string) => workflow.indexOf(key) + 1;
  function note(text: string) {
    setLog((old) => [...old.slice(-199), { time: new Date().toLocaleTimeString('vi-VN'), text }]);
  }
  function say(text: string) {
    setNotice(text);
    if (text) note(text);
  }
  function canVisit(n: number) {
    if (busy) return false;
    if (!photos.length) return n === 1;
    if (!native) {
      if (n === 3) return !!run?.report.dense || (!!browserModel.current && run?.report.status === 'complete');
      if (n === 4) return !!dem || (mapped && !!run?.report.dense && !!browserModel.current);
      if (n === 5) return !!ortho || (mapped && !!dem && !!browserModel.current);
      if (n === 6) return !!run;
      return true;
    }
    if (n === 3) return !!dem || (mapped && !!(native || browserModel.current));
    if (n === 4) return !!ortho || (!!dem && mapped && !!(native || browserModel.current));
    if (n === 5) return !!run;
    return true;
  }
  // Why a step cannot open yet. Empty when it can.
  function reason(n: number) {
    if (busy) return 'Đang xử lý';
    if (n === 1) return '';
    if (!photos.length) return 'Chưa có ảnh';
    if (canVisit(n)) return '';
    if (!run) return n === workflow.length ? 'Chưa có kết quả' : 'Căn ảnh trước';
    if (run.report.status !== 'complete') return 'Căn ảnh chưa đạt';
    const key = workflow[n - 1];
    if (key !== 'Điểm dày' && !mapped) return 'Cần GPS hoặc mốc đo';
    if (!native && !browserModel.current) return 'Chạy lại Căn ảnh trong phiên này';
    if (key === 'Tạo DEM') return 'Dựng điểm dày trước';
    return 'Tạo DEM trước';
  }
  // Whether a finished step can run again with new settings in this session.
  function rerun(n: number) {
    if (busy) return 'Đang xử lý';
    if (native) return mapped ? '' : 'Cần GPS hoặc mốc đo';
    if (!browserModel.current || run?.report.status !== 'complete') return 'Chạy lại Căn ảnh trong phiên này';
    const key = workflow[n - 1];
    if (key !== 'Điểm dày' && !mapped) return 'Cần GPS hoặc mốc đo';
    if (key === 'Tạo DEM' && !run.report.dense) return 'Dựng điểm dày trước';
    if (key === 'Tạo Ortho' && !dem) return 'Tạo DEM trước';
    return '';
  }
  function step(n: number): { tone: Tone; text: string } {
    const key = workflow[n - 1];
    const complete = [
      !check.missing && photos.length > 0,
      run?.report.status === 'complete',
      !!run?.report.dense,
      !!dem,
      !!ortho,
    ][native && n > 2 ? n : n - 1];
    const phase =
      pending === 'auto' || pending === 'align'
        ? 'Căn ảnh'
        : pending === 'dense'
          ? 'Điểm dày'
          : pending === 'dem'
            ? 'Tạo DEM'
            : 'Tạo Ortho';
    if (working === n) return { tone: 'running', text: 'Đang chạy' };
    if (!photos.length && n > 1) return { tone: 'empty', text: '' };
    if (fault === n) return { tone: 'error', text: 'Lỗi · xem nhật ký' };
    if (n === 2 && run?.report.status === 'rejected') return { tone: 'error', text: 'Mốc không đạt' };
    if (pending && phase === key) return { tone: 'stale', text: 'Bị gián đoạn' };
    if (n === 1 && photos.length && check.missing)
      return { tone: 'locked', text: 'Cần thêm ' + check.missing + ' ảnh' };
    if (complete) return { tone: 'done', text: 'Xong' };
    if (n === 2 && needGPS) return { tone: 'locked', text: 'Thiếu GPS có độ cao' };
    const why = reason(n);
    if (why) return { tone: 'locked', text: why };
    return {
      tone: n === 1 && !photos.length ? 'empty' : 'ready',
      text: n === 1 && !photos.length ? 'Chưa có ảnh' : 'Sẵn sàng',
    };
  }
  function reveal(next?: Run) {
    if (!next) return;
    const id: Pane = next.files.has('ortho.png')
      ? 'ortho'
      : next.files.has('dsm.png') || next.files.has('dtm.png')
        ? 'dem'
        : 'model';
    // The product panel is added by the layout effect after this render.
    requestAnimationFrame(() => {
      space.open(id);
      // A rejected or partial run explains itself in the report.
      if (next.report.status !== 'complete') space.open('console');
    });
  }

  function done(msg: string) {
    stop.current = undefined;
    setNeed(undefined);
    setWorking(0);
    executing(false);
    progress(undefined);
    setPlacing(false);
    say(friendlyError(msg));
  }
  function start() {
    executing(true);
    setFault(0);
    setPlacing(false);
    progress({ label: 'Đang chuẩn bị', percent: 0 });
    say('');
  }
  function publishWeb() {
    start();
    const controller = (stop.current = new AbortController());
    return { signal: controller.signal, progress };
  }
  function detach() {
    checkpoint.current = undefined;
    setPending(undefined);
  }
  const [draft, setDraft] = useState<Params>();
  const [queued, setQueued] = useState<'auto' | 'align'>();
  const pendingSettings = draft ?? params;
  const unavailable = busy || check.missing > 0 || (pendingSettings.ref.mode === 'gps' && !check.gps);
  useEffect(() => {
    if (dialog !== 'align') setDraft(undefined);
  }, [dialog]);
  useEffect(() => {
    if (queued) {
      setQueued(undefined);
      void process(queued);
    }
  }, [queued]);
  function applySettings(launch?: 'auto' | 'align') {
    if (storage.autoSave !== autoSave || storage.copy !== copy) {
      setAutoSave(storage.autoSave);
      setCopy(storage.copy);
      detach();
    }
    if (storage.bundle !== bundle) {
      setBundle(storage.bundle);
      save(undefined);
    }
    if (draft) {
      const { quality, after, ...rest } = draft.profile;
      const { quality: previous, after: _, ...base } = params.profile;
      if (JSON.stringify([rest, draft.ref]) !== JSON.stringify([base, params.ref])) change(draft);
      else {
        setParams(draft);
        if (changedParts(previous ?? original, quality ?? original).length) {
          save(undefined);
          setPending(undefined);
          say('Đã lưu thiết lập. Bình đồ đang hiển thị giữ chất lượng cũ tới khi chạy lại.');
        }
      }
    }
    setDialog(undefined);
    if (launch) setQueued(launch);
  }
  function change(p: Params) {
    detach();
    browserModel.current = undefined;
    setParams(p);
    save(undefined);
    result(undefined);
    setFault(0);
    say('');
  }
  useEffect(() => {
    const unsubscribe = native?.subscribe((p) => {
      if (p.label) progress(p);
    });
    return () => {
      stop.current?.abort();
      unsubscribe?.();
      batch.current++;
    };
  }, []);
  // Log each kind of progress once, not every counter update.
  const kind = useRef('');
  useEffect(() => {
    const label = state?.label;
    const k = label?.replace(/[\d.,/%·\s]+/g, ' ').trim() ?? '';
    if (label && k !== kind.current) note(label);
    kind.current = k;
  }, [state?.label]);
  const visible = photos.map((_, i) => i).filter((i) => filter === 'Tất cả' || photoStatus(photos[i]) === filter);
  const pos = visible.indexOf(selected);
  function reset() {
    batch.current++;
    review(false);
    setPhotos([]);
    select(0);
    filterBy('Tất cả');
    chooseMark(0);
    // Sau khi thêm ảnh is about the next add, so it outlives the photo set.
    change({ ...defaults, profile: { ...defaults.profile, after: params.profile.after } });
    done('');
  }
  async function add(files: FileList | File[] | null, fromFolder = false, refs?: Picked['refs']) {
    if (!files?.length || busy) return;
    const additions = orderedFlight(Array.from(files), fromFolder).filter(
      (f) => /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg',
    );
    const skipped = files.length - additions.length;
    if (!additions.length) {
      say('Chọn ảnh JPG hoặc JPEG.');
      return;
    }
    const token = ++batch.current;
    const seen = new Map<string, number>();
    photos.forEach((p, i) => {
      if (p.sha256 && p.duplicateOf == null) seen.set(p.sha256, i);
    });
    const tick = (n: number) =>
      progress({
        label: 'Kiểm tra ảnh ' + Math.min(n + 1, additions.length) + '/' + additions.length,
        percent: (100 * n) / additions.length,
      });
    try {
      tick(0);
      const group = (
        await inspectPhotos(additions, seen, photos.length, photoWorker, tick, () => token === batch.current)
      )?.map((p) => ({ ...p, ref: refs?.get(p.file) }));
      if (!group) return;
      setPhotos([...photos, ...group]);
      filterBy('Tất cả');
      space.open('photo');
      change(
        // An untouched reference follows the photos; other settings, such as Sau khi thêm ảnh, do not count.
        params.ref === defaults.ref && readiness([...photos, ...group]).gps
          ? {
              ...params,
              ref: { ...params.ref, mode: 'gps' },
              profile: !native && params.profile === defaults.profile && params.profile.mode === 'balanced'
                ? { ...params.profile, mode: 'high', side: presets.high[0], tile: presets.high[3] }
                : params.profile,
            }
          : params,
      );
      done(skipped ? 'Đã bỏ qua ' + skipped + ' tệp khác định dạng.' : '');
      note('Đã thêm ' + group.length + ' ảnh.');
      setAdded((n) => n + 1);
    } catch (e) {
      done(friendlyError(e));
    }
  }
  async function load(files: File[], isResult = false, chosen?: Found[]) {
    if (!files.length || busy) return;
    try {
      if (isResult) {
        if (!snapshot) throw Error('Mở đúng dự án đã lưu trước.');
        const tree = filesByName(files),
          manifest = tree.get('report.json');
        if (!manifest) throw Error('Chọn thư mục .ovresult.');
        progress({ label: 'Kiểm tra sản phẩm', percent: 0 });
        const report = parseResult(await manifest.text(), snapshot);
        if (native) {
          const opened = await native.reopen(manifest);
          const checked = parseResult(opened.json, snapshot, report.id);
          const previews = new Map(
            Object.entries(opened.previews).map(([name, data]) => [
              name,
              new File([new Uint8Array(data)], name, { type: 'image/png' }),
            ]),
          );
          const next = { report: checked, files: previews, local: true };
          result(next);
          setFault(0);
          reveal(next);
          done('');
          return;
        }
        // Only switch sessions once the whole manifest has been verified.
        const verified = new Map([['report.json', manifest]]);
        for (const [name, expected] of Object.entries(report.files)) {
          const f = tree.get(name);
          if (!f || (await hash(f)) !== expected) throw Error('Thiếu hoặc sai tệp ' + name);
          verified.set(name, f);
        }
        detach();
        browserModel.current = undefined;
        const next = { report, files: verified, local: false };
        result(next);
        setFault(0);
        reveal(next);
      } else {
        const opened = await openProject(
          files,
          (i) => progress({ label: 'Đọc ảnh ' + (i + 1), percent: 0 }),
          photoWorker,
          (rows) => linked(rows, chosen),
        );
        reset();
        setPhotos(opened.photos);
        save(opened.snapshot);
        setParams(opened.params);
      }
      done('');
    } catch (e) {
      done(friendlyError(e));
      if (e instanceof Missing) setNeed({ e, files });
    }
  }
  async function web(launch: Phase, restore?: Job, choice?: Quality, chosen?: Found[]) {
    if (busy) return;
    // SPEC 118 T039: a run that builds a new Ortho lets the shown one go (T032, T038), so a stop or failure loses it.
    // Not asked where the autosave holds the shown run at the same quality: neither begin() nor surface() replaces
    // that result, and Chạy tiếp builds the same Ortho again from the saved DEM and tiles.
    const shown = run?.files.has('ortho.png') ? run : undefined;
    const ortho =
      launch === 'ortho' ||
      (launch === 'auto' && params.profile.stage === 'full' && params.profile.outputs.includes('ortho'));
    const kept = (r: Run) =>
      !restore &&
      autoSave &&
      !!checkpoint.current &&
      stored.current === r.report.id &&
      !changedParts(r.report.config.quality ?? original, choice ?? params.profile.quality ?? original).length;
    if (
      shown &&
      ortho &&
      !restore?.complete &&
      !kept(shown) &&
      !confirm(
        'Tạo Ortho mới sẽ bỏ bình đồ đang hiện để đủ bộ nhớ. Nếu dừng hoặc lỗi giữa chừng thì bình đồ cũ mất. Xuất bình đồ trước nếu cần giữ. Tiếp tục?',
      )
    )
      return progress(undefined);
    stored.current = undefined;
    start();
    const target = launch === 'dense' ? 3 : launch === 'dem' ? 4 : launch === 'ortho' ? 5 : 2;
    setWorking(target);
    const abort = (stop.current = new AbortController());
    const old = restore ?? checkpoint.current;
    const cache = !!restore || autoSave;
    const id = old?.id ?? crypto.randomUUID();
    let reached = target;
    let lastStage = '';
    // A finished autosave opened without its originals: the result shows, the photos are asked for.
    let later: Missing | undefined,
      applied = false;
    const execute = async () => {
      let input = { photos: restore ? photos : await originals(photos, chosen), params, snapshot };
      if (input.photos !== photos) setPhotos(input.photos);
      const q = params.profile.quality ?? original;
      if (choice && changedParts(q, choice).length) {
        input = {
          photos: input.photos,
          params: { ...params, profile: { ...params.profile, quality: choice } },
          snapshot: undefined,
        };
      }
      if (restore) {
        progress({ label: 'Đang mở bản tự lưu', percent: 0 });
        const saved = await reopen(restore, owner);
        abort.signal.throwIfAborted();
        // SPEC 117 FR-1173: linked photos are read again where they are; a finished run opens without them.
        const found = await linked(saved.photos, chosen).catch((e) => {
          if (!restore.complete || !(e instanceof Missing)) throw e;
          later = e;
          return saved.photos.map((p) => (p.file ? { file: p.file, ref: p.ref } : standIn(p)));
        });
        abort.signal.throwIfAborted();
        // The folder picked again stays in the autosave: a later Chạy tiếp reads it without asking.
        if (chosen) await relink(restore, found);
        input = {
          photos: saved.photos.map((p, i) => ({ ...p, ...found[i] })),
          params: saved.params,
          snapshot: saved.snapshot,
        };
        result(undefined);
        filterBy('Tất cả');
        chooseMark(0);
        space.open('photo');
        setPhotos(input.photos);
        setParams(input.params);
        save(input.snapshot);
        select(0);
        setAutoSave(true);
        browserModel.current = undefined;
        checkpoint.current = restore;
        applied = true;
      }
      let job: Job | undefined;
      if (cache) {
        progress({
          label: restore?.complete
            ? 'Đang mở kết quả'
            : old
              ? 'Đang đọc mốc tự lưu'
              : 'Đang lưu ảnh trên máy · giữ tab mở',
          percent: 1,
        });
        job = restore?.complete ? restore : await begin(owner, launch, input, id, old, copy);
        // A folder picked again for a run that goes on from its autosave stays in that autosave.
        if (chosen && old && !restore) await relink(job, input.photos);
        checkpoint.current = job;
      }
      if (choice && input.params !== params) {
        setParams(input.params);
        save(undefined);
        result(undefined);
      }
      abort.signal.throwIfAborted();
      const { processBrowser } = await import('./browser');
      const previous = !restore && (!cache || old) ? browserModel.current : undefined;
      const last = previous && !restore ? run : undefined;
      // SPEC 118 T032, T037, T038: surface() lets the shown Ortho go as it starts a new one, whether this run reuses
      // that result or not (Tự lưu turned on again, a restore). Where Chrome cannot page Blobs to disk (a private
      // window, a nearly full disk) it holds 2 GiB of them, which old and new Ortho passed (research.md).
      const dropShown = () => {
        if (!run?.files.has('ortho.png')) return;
        const kept = dropOrtho(run);
        // Unless a changed quality has just cleared it.
        result((shown) => (shown === run ? kept : shown));
      };
      const built = await processBrowser(
        input.photos,
        input.params,
        launch,
        input.snapshot,
        abort.signal,
        (update) => {
          if (/^(Đã lưu · |Dùng lại · |Đã đóng gói |Dùng lại cloud[.])/.test(update.label)) {
            lastStage = update.label;
          }
          if (update.label.startsWith('Đã lưu bước · ') || update.label.startsWith('Đã khôi phục đến ')) {
            lastStage = update.label;
            note(lastStage);
            return;
          }
          if (launch === 'auto' && update.percent < 99) {
            reached = update.percent >= 86 ? 5 : update.percent >= 85 ? 4 : update.percent >= 70 ? 3 : 2;
            setWorking(reached);
          }
          progress(update);
        },
        previous,
        job && { id: job.id, revision: job.revision, owner },
        !!restore?.complete,
        last,
        dropShown,
      ).catch(async (e) => {
        // SPEC 117 FR-1173: a photo changed during the run stops it with its name; the progress stays.
        throw (!abort.signal.aborted && (await changedDuring(input.photos))) || e;
      });
      abort.signal.throwIfAborted();
      browserModel.current = built.model;
      result(built.run);
      // processBrowser saved this result last (a finished autosave: read it).
      stored.current = job && built.run.report.id;
      setPending(undefined);
      reveal(built.run);
      done(
        job
          ? (restore?.complete ? 'Đã mở kết quả tự lưu.' : 'Đã tự lưu trên máy.') +
              (job.durable ? '' : ' Trình duyệt có thể dọn dữ liệu khi thiếu chỗ.') +
              (later ? ' ' + later.message : '')
          : '',
      );
      if (later && restore) setNeed({ e: later, launch, job: restore });
    };
    try {
      if (cache) await exclusive(id, execute);
      else await execute();
    } catch (e) {
      if (cache && checkpoint.current && (!restore || applied) && !restore?.complete) setPending(launch);
      if (!abort.signal.aborted) setFault(reached);
      done(abort.signal.aborted
        ? cache && checkpoint.current
          ? 'Đã dừng. ' + (lastStage || 'Bấm Chạy tiếp để dùng lại mốc đã lưu.')
          : 'Đã dừng. Chưa có mốc tự lưu.'
        : friendlyError(e));
      // A saved run that reached its checkpoint goes on from there in this tab, with or without Tự lưu.
      if (e instanceof Missing) setNeed({ e, launch, choice, job: restore && !applied ? restore : undefined });
    }
  }
  async function process(launch?: 'dense' | 'auto' | 'align' | 'dem' | 'ortho', chosen?: Found[]) {
    if (busy || (launch && blocked)) return;
    const target = launch === 'dem' ? 3 : launch === 'ortho' ? 4 : 2;
    try {
      progress({ label: 'Chuẩn bị dự án', percent: 0 });
      if (launch && !native) return web(launch);
      if (launch === 'dense') throw Error('Chọn Chạy tự động để dựng điểm dày.');
      const list = snapshot || native ? photos : await originals(photos, chosen);
      if (list !== photos) setPhotos(list);
      const saved =
        snapshot ||
        (await saveProject(
          params,
          list,
          (i) =>
            progress({
              label: (native ? 'Liên kết ảnh ' : 'Lưu ảnh ') + (i + 1),
              percent: (100 * i) / photos.length,
            }),
          bundle,
        ));
      if (!saved) {
        done('Đã hủy lưu.');
        return;
      }
      save(saved);
      if (!launch || !native) {
        done('Đã lưu dự án .ovfly');
        return;
      }
      start();
      const id = crypto.randomUUID();
      setWorking(target);
      const { json, previews } = await native.run(id, launch);
      const report = parseResult(json, saved, id);
      const files = new Map(
        Object.entries(previews).map(([name, data]) => [
          name,
          new File([new Uint8Array(data)], name, { type: 'image/png' }),
        ]),
      );
      const next = { report, files, local: true };
      result(next);
      reveal(next);
      done('');
    } catch (e) {
      if (launch) setFault(target);
      done(friendlyError(e));
      if (e instanceof Missing) setNeed({ e, save: true });
    }
  }
  // SPEC 117 FR-1171: the browser's pickers keep a reference to each photo; other browsers use the inputs.
  // Windows links photos by their disk path, which only Files from the inputs carry.
  function pick(folder: boolean) {
    if (native || !canChoose(folder)) return (folder ? directory : input).current?.click();
    void choose(folder).then(
      (p) => p && add(p.files, false, p.refs),
      (e) => say(friendlyError(e)),
    );
  }
  // SPEC 117 FR-1173: do again what failed once its photos can be read.
  const retry = (chosen?: Found[]) =>
    need?.files
      ? load(need.files, false, chosen)
      : need?.save
        ? process(undefined, chosen)
        : need?.launch && web(need.launch, need.job, need.choice, chosen);
  async function repick(picked?: Picked) {
    if (!need) return;
    if (!picked) {
      if (!canChoose(true)) return again.current?.click();
      picked = await choose(true).catch((e) => void say(friendlyError(e)));
      if (!picked) return;
    }
    progress({ label: 'Kiểm tra ảnh đã chọn', percent: 0 });
    try {
      const chosen = await match(need.e.rows, picked);
      progress(undefined);
      void retry(chosen);
    } catch (e) {
      // The choice stays open for another folder.
      progress(undefined);
      say(friendlyError(e));
    }
  }

  const current = photos[selected];
  const count = photos.filter((p) => photoStatus(p) === 'GPS').length;
  const points = () =>
    new File([JSON.stringify(photoPoints(photos))], 'flycam.geojson', { type: 'application/geo+json' });
  const m = params.marks[mark];
  const gcp = params.ref.mode === 'gcp';
  const away = !!current && isStandIn(current.file);
  const canPlace = gcp && !!m && !busy && !away;
  const aligned = useMemo(() => {
    if (!run) return undefined;
    const ok = new Set(run.report.cameras.map((c) => c.index));
    run.report.unregistered.forEach((i) => ok.delete(i));
    return (i: number) => ok.has(i);
  }, [run]);
  function move(n: number) {
    if (n >= 0 && n < visible.length) select(visible[n]);
  }
  function close() {
    if (snapshot || checkpoint.current || confirm('Đóng bộ ảnh chưa lưu?')) reset();
  }
  const why = (n: number) => reason(n);
  const last = workflow.length;
  const stepAction = (n: number, id: string, title: string, glyph: Action['glyph'], run: () => void): Action => ({
    id,
    title,
    glyph,
    off: why(n),
    state: step(n).text,
    run,
  });
  const steps: Action[] = [
    { ...stepAction(1, 'add', 'Thêm ảnh…', 'addPoint', () => pick(false)), key: 'Ctrl+O', state: undefined },
    // SPEC 117 FR-1176: the settings open before the first add, so Sau khi thêm ảnh can apply to it.
    { ...stepAction(2, 'align', 'Căn ảnh…', 'processing', () => configure(false)), off: busy ? 'Đang xử lý' : '' },
    ...(native ? [] : [stepAction(3, 'dense', 'Dựng điểm dày…', 'draw', () => setDialog('dense'))]),
    stepAction(stepOf('Tạo DEM'), 'dem', 'Tạo DEM…', 'area', () => setDialog('dem')),
    stepAction(stepOf('Tạo Ortho'), 'ortho', 'Tạo Ortho…', 'grid', () => setDialog('ortho')),
    stepAction(last, 'export', 'Xuất…', 'exportLayer', () => space.open('export')),
  ];
  // SPEC 117 FR-1175: run at once with the current settings, no dialog.
  const quick = (launch: 'align' | 'auto', title: string, glyph: Action['glyph']): Action => ({
    id: launch + '.run',
    title,
    glyph,
    off: quickOff(launch, {
      busy,
      photos: photos.length,
      missing: check.missing,
      needGPS,
      stage: params.profile.stage,
    }),
    run: () => void process(launch),
  });
  const alignRun = quick('align', 'Căn ảnh', 'processing'),
    autoRun = quick('auto', 'Chạy tự động', 'refresh');
  // SPEC 117 FR-1176: once per successful add, after the added photos and settings have rendered.
  const [added, setAdded] = useState(0);
  useEffect(() => {
    const after = params.profile.after;
    if (!added || !after) return;
    const why = (after === 'auto' ? autoRun : alignRun).off;
    if (why) say('Không tự ' + (after === 'auto' ? 'chạy tự động' : 'căn ảnh') + ': ' + why + '.');
    else void process(after);
  }, [added]);
  const file = {
    open: {
      id: 'open',
      title: 'Mở dự án…',
      glyph: 'open',
      key: 'Ctrl+Shift+O',
      off: busy ? 'Đang xử lý' : '',
      run: () => folder.current?.click(),
    },
    folder: {
      id: 'folder',
      title: 'Thêm thư mục ảnh…',
      glyph: 'layer',
      off: busy ? 'Đang xử lý' : '',
      run: () => pick(true),
    },
    save: {
      id: 'save',
      title: 'Lưu dự án',
      glyph: 'save',
      key: 'Ctrl+S',
      off: busy ? 'Đang xử lý' : !photos.length ? 'Chưa có ảnh' : snapshot ? 'Đã lưu' : '',
      run: () => void process(),
    },
    result: {
      id: 'result',
      title: 'Mở kết quả…',
      glyph: 'database',
      off: busy ? 'Đang xử lý' : !snapshot ? 'Mở hoặc lưu dự án trước' : '',
      run: () => output.current?.click(),
    },
    three: {
      id: 'three',
      title: 'Mở trong OpenViệt 3D',
      glyph: 'database',
      off: busy || !run?.files.has('cloud.ply') ? 'Cần đám mây điểm' : '',
      run: () => {
        const cloud = run?.files.get('cloud.ply');
        if (cloud) onThree?.([new File([cloud], 'cloud.ply')]);
      },
    },
    geojson: {
      id: 'geojson',
      title: 'Xuất GeoJSON (' + count + ')',
      glyph: 'exportLayer',
      off: busy ? 'Đang xử lý' : !count ? 'Chưa có ảnh có GPS' : '',
      run: () => downloadBlob(points(), 'flycam.geojson'),
    },
    close: {
      id: 'close',
      title: 'Bỏ bộ ảnh khỏi phiên',
      glyph: 'clear',
      off: busy ? 'Đang xử lý' : !photos.length ? 'Chưa có ảnh' : '',
      run: close,
    },
  } satisfies Record<string, Action>;
  const tools = {
    audit: {
      id: 'audit',
      title: 'Kiểm tra ảnh bay',
      glyph: 'table',
      off: busy ? 'Đang xử lý' : !photos.length ? 'Chưa có ảnh' : '',
      run: () => review(true),
    },
    raster: {
      id: 'ortho.gis',
      title: 'Mở GeoTIFF Ortho trên GIS',
      glyph: 'layer',
      off: busy || !run?.files.has('ortho.tif') ? 'Cần bình đồ' : '',
      run: () => {
        const f = run?.files.get('ortho.tif');
        if (f) onMap?.(f);
      },
    },
    map: {
      id: 'map',
      title: 'Xem trên GIS',
      glyph: 'locate',
      off: busy ? 'Đang xử lý' : !count ? 'Chưa có ảnh có GPS' : '',
      run: () => onMap?.(points()),
    },
  } satisfies Record<string, Action>;
  const docs: Action[] = (
    [
      ['model', 'Mô hình 3D', run ? '' : 'Chưa căn ảnh'],
      ['ortho', 'Bình đồ', ortho ? '' : 'Chưa tạo Ortho'],
      ['dem', 'Bề mặt', dem ? '' : 'Chưa tạo DEM'],
      ['photo', 'Ảnh chụp', ''],
    ] as const
  ).map(([id, title, off]) => ({
    id: 'view.' + id,
    title,
    glyph: id === 'model' ? 'model' : id === 'ortho' ? 'layer' : id === 'dem' ? 'style' : 'identify',
    off,
    pressed: space.active === id,
    run: () => space.open(id),
  }));
  const panes: Action[] = (['workspace', 'reference', 'photos', 'console', 'export'] as Pane[]).map((id) => ({
    id: 'pane.' + id,
    title: {
      workspace: 'Không gian làm việc',
      reference: 'Tham chiếu',
      photos: 'Ảnh',
      console: 'Báo cáo / Nhật ký',
      export: 'Xuất sản phẩm',
    }[id as 'workspace'],
    glyph:
      id === 'workspace'
        ? 'list'
        : id === 'reference'
          ? 'table'
          : id === 'photos'
            ? 'grid'
            : id === 'console'
              ? 'info'
              : 'exportLayer',
    state: space.has(id) ? 'Đang mở' : '',
    run: () => space.toggle(id),
  }));
  const addMark = () => {
    let k = params.marks.length + 1;
    while (params.marks.some((x) => x.id === 'M' + k)) k++;
    change({ ...params, marks: [...params.marks, { id: 'M' + k, role: 'control', xyz: [0, 0, 0], observations: [] }] });
    chooseMark(params.marks.length);
    setPlacing(true);
    space.open('photo');
  };
  const stopAction: Action = {
    id: 'stop',
    title: 'Dừng xử lý',
    glyph: 'clear',
    off: processing ? '' : 'Không có tác vụ đang chạy',
    run: () => (native ? native.cancel() : stop.current?.abort()),
  };
  // Kept, dimmed, while it runs: a button that left the toolbar would drop the keyboard focus.
  const resume: Action[] =
    !native
      ? [
          {
            id: 'resume',
            title: 'Chạy tiếp',
            glyph: 'next',
            off: busy ? 'Đang xử lý' : '',
            run: () => pending && !need ? void web(pending) : setPicker(true),
          },
        ]
      : [];
  const processPhotos: Action = {
    id: 'process', title: 'Xử lý', glyph: 'refresh', off: busy ? 'Đang xử lý' : '',
    run: () => configure(true),
  };
  const settings: Action = { ...steps[1], id: 'settings', title: 'Cài đặt', glyph: 'processing', state: undefined };
  const menus: Record<string, Action[]> = {
    Tệp: [
      steps[0],
      file.folder,
      file.open,
      file.save,
      file.result,
      file.geojson,
      file.close,
      ...(onCloud ? [{ id: 'cloud', title: 'Tệp ứng dụng', glyph: 'database', run: onCloud } as Action] : []),
    ],
    'Chỉnh sửa': [
      {
        id: 'rename',
        title: 'Đổi tên dự án',
        glyph: 'edit',
        off: photos.length ? '' : 'Chưa có ảnh',
        run: () => title.current?.focus(),
      },
      {
        id: 'mark.add',
        title: 'Thêm mốc',
        glyph: 'addPoint',
        off: busy ? 'Đang xử lý' : !gcp ? 'Chọn GCP ở Tham chiếu' : !photos.length ? 'Chưa có ảnh' : '',
        run: addMark,
      },
      {
        id: 'mark.place',
        title: placing ? 'Thôi đặt mốc trên ảnh' : 'Đặt mốc trên ảnh',
        glyph: 'locate',
        off: canPlace ? '' : !gcp ? 'Chọn GCP ở Tham chiếu' : away ? 'Ảnh gốc chưa đọc được' : 'Thêm mốc trước',
        run: () => {
          setPlacing(!placing);
          space.open('photo');
        },
      },
      {
        id: 'photo.prev',
        title: 'Ảnh trước',
        glyph: 'previous',
        key: 'PageUp',
        off: pos > 0 ? '' : 'Đang ở ảnh đầu',
        run: () => move(pos - 1),
      },
      {
        id: 'photo.next',
        title: 'Ảnh sau',
        glyph: 'next',
        key: 'PageDown',
        off: pos >= 0 && pos < visible.length - 1 ? '' : 'Đang ở ảnh cuối',
        run: () => move(pos + 1),
      },
    ],
    Xem: [
      ...docs,
      ...panes,
      { id: 'layout.reset', title: 'Khôi phục bố cục mặc định', glyph: 'refresh', run: space.reset },
    ],
    'Quy trình': [steps[0], processPhotos, autoRun, alignRun, ...steps.slice(1), ...resume, stopAction],
    'Công cụ': [
      settings, tools.audit,
      ...(onThree ? [file.three] : []),
      ...(onMap ? [tools.map, tools.raster] : []),
      file.geojson,
    ],
    'Trợ giúp': [
      ...(workbench
        ? [{ id: 'palette', title: 'Tìm lệnh', glyph: 'identify', key: 'Ctrl+K', run: workbench.openPalette } as Action]
        : []),
      { id: 'notices', title: 'Giấy phép thư viện', glyph: 'info', href: notices, run: () => {} },
    ],
  };
  useCommands(
    workbench?.commands,
    Object.values(menus)
      .flat()
      .filter((a) => a.id !== 'palette'),
    active,
  );
  // Flycam stays mounted behind other tools so its Dockview, photos and results survive.
  useEffect(() => {
    if (!active) {
      setDialog(undefined);
      review(false);
      setPicker(false);
    }
  }, [active]);

  const node = (
    id: string,
    label: string,
    glyph: Action['glyph'],
    n: number,
    open: () => void,
    menu: Action[],
    text?: string,
  ): TreeNode => {
    const s = step(n);
    return { id, label, glyph, tone: s.tone, state: s.tone === 'done' && text ? text : s.text, open, menu };
  };
  const nodes: TreeNode[] = [
    node(
      'photos',
      'Ảnh (' + photos.length + ')',
      'grid',
      1,
      () => space.open('photos'),
      [steps[0], file.folder, tools.audit, file.close],
      check.valid + ' dùng được',
    ),
    {
      id: 'marks',
      label: 'Mốc đo (' + params.marks.length + ')',
      glyph: 'locate',
      tone: params.marks.length ? 'done' : 'empty',
      state: gcp ? 'GCP' : params.ref.mode === 'gps' ? 'GPS ảnh' : 'Tương đối',
      open: () => space.open('reference'),
      menu: [
        { id: 'open.reference', title: 'Mở Tham chiếu', glyph: 'table', run: () => space.open('reference') },
        menus['Chỉnh sửa'][1],
      ],
    },
    node(
      'align',
      'Căn ảnh',
      'processing',
      2,
      () => (run ? space.open('model') : !steps[1].off && configure(true)),
      [docs[0], steps[1], alignRun, autoRun],
      run && run.report.registered + '/' + run.report.total + ' ảnh',
    ),
    ...(native
      ? []
      : [
          node(
            'dense',
            'Đám mây điểm',
            'draw',
            3,
            () => (run?.report.dense ? space.open('model') : !why(3) && setDialog('dense')),
            [docs[0], steps[2]],
            run?.report.dense?.toLocaleString('vi-VN') + ' điểm',
          ),
        ]),
    node(
      'dem',
      'Mô hình độ cao (DEM)',
      'area',
      stepOf('Tạo DEM'),
      () => (dem ? space.open('dem') : !why(stepOf('Tạo DEM')) && setDialog('dem')),
      [docs[2], steps[native ? 2 : 3]],
    ),
    node(
      'ortho',
      'Bình đồ (Ortho)',
      'grid',
      stepOf('Tạo Ortho'),
      () => (ortho ? space.open('ortho') : !why(stepOf('Tạo Ortho')) && setDialog('ortho')),
      [docs[1], steps[native ? 3 : 4]],
    ),
  ];

  const summary = photos.length ? (
    <>
      <strong>
        {check.valid}/{photos.length} ảnh dùng được
      </strong>
      {!!check.duplicates && <span> · {check.duplicates} trùng</span>}
      {!!check.broken && <span> · {check.broken} không đọc được</span>}
      {!!check.missing && (
        <span className="fly-why"> · Cần thêm {check.missing} ảnh JPEG khác nhau chụp cùng khu vực.</span>
      )}
    </>
  ) : (
    <strong>Chưa có ảnh</strong>
  );
  const unlinked = photos.filter((p) => !p.ref?.root),
    copied = copy ? unlinked : [];
  const hint = check.missing
    ? 'Cần thêm ' + check.missing + ' ảnh JPEG khác nhau chụp cùng khu vực.'
    : needGPS
      ? 'Thiếu vị trí có độ cao. Chọn Đám mây 3D ở Sản phẩm khi chạy tự động để tiếp tục.'
      : native
        ? snapshot
          ? 'Đã lưu dự án. Có thể chạy lại.'
          : 'Căn ảnh trước hoặc chạy tự động. Chọn nơi lưu khi được hỏi.'
        : autoSave
          ? copied.length
            ? 'Tự lưu tiến độ và chép ' +
              copied.length +
              ' ảnh (' +
              volume(copied.reduce((n, p) => n + p.file.size, 0)) +
              ') vào trình duyệt.'
            : 'Tự lưu tiến độ, ảnh gốc giữ nguyên chỗ cũ.' +
              (unlinked.length ? ' Mở lại trang thì cần chọn lại thư mục ảnh.' : '')
          : 'Tự lưu đang tắt. Đóng trang sẽ mất tiến độ.';

  const startPage = (
    <div className="ov-fly-start">
      <section className="fly-card fly-begin">
        <h2>Bắt đầu chuyến bay</h2>
        <p>Kéo thả ảnh JPEG có vùng chồng phủ vào cửa sổ này, hoặc chọn ảnh từ máy.</p>
        <div className="fly-actions">
          <Button type="primary" disabled={busy} onClick={() => pick(false)}>
            Chọn ảnh
          </Button>
          <Button disabled={busy} onClick={() => pick(true)}>
            Chọn thư mục
          </Button>
          <Button disabled={busy} onClick={() => folder.current?.click()}>
            Mở dự án
          </Button>
        </div>
        <small>
          {native
            ? 'Thử nhanh bằng Mở dự án → Du-an-mau.ovfly trong thư mục ứng dụng.'
            : 'Căn ảnh và dựng 3D ngay trên web. Ảnh không tải lên máy chủ.'}
        </small>
      </section>
      {!native && <Recovery owner={owner} busy={busy} onOpen={(job) => web(job.phase, job)} />}
    </div>
  );
  const photoTools = (
    <>
      <button type="button" aria-label="Ảnh trước" disabled={pos <= 0} onClick={() => move(pos - 1)}>
        ‹
      </button>
      <span>
        {pos + 1} / {visible.length}
      </span>
      <button type="button" aria-label="Ảnh sau" disabled={pos === visible.length - 1} onClick={() => move(pos + 1)}>
        ›
      </button>
      {gcp && (
        <button
          type="button"
          aria-pressed={placing && canPlace}
          disabled={!canPlace}
          onClick={() => setPlacing(!placing)}
        >
          Đặt mốc {m?.id ?? ''}
        </button>
      )}
    </>
  );
  const slots = {
    workspace: <Tree name={params.name} nodes={nodes} />,
    reference: (
      <fieldset disabled={busy} className="fly-pane">
        <Reference
          photos={photos}
          params={params}
          change={change}
          run={run}
          selected={selected}
          select={(i) => {
            filterBy('Tất cả');
            select(i);
            space.open('photo');
          }}
          mark={mark}
          chooseMark={(i) => {
            chooseMark(i);
            setPlacing(true);
          }}
          aligned={aligned}
        >
          <Survey
            params={params}
            change={change}
            index={mark}
            setIndex={(i) => {
              chooseMark(i);
              setPlacing(true);
            }}
            photo={selected}
            notice={say}
          />
        </Reference>
      </fieldset>
    ),
    photos: (
      <PhotoPane
        photos={photos}
        visible={visible}
        selected={selected}
        select={(i) => {
          select(i);
          space.open('photo');
        }}
        filter={filter}
        setFilter={filterBy}
        aligned={aligned}
        summary={summary}
      />
    ),
    console: (
      <div className="fly-console">
        <section aria-labelledby="fly-log">
          <h3 id="fly-log">Nhật ký</h3>
          {log.length ? (
            <ol className="fly-log">
              {log.map((l, i) => (
                <li key={i}>
                  <time>{l.time}</time> {l.text}
                </li>
              ))}
            </ol>
          ) : (
            <p className="fly-empty">Các bước xử lý và thông báo sẽ hiện ở đây.</p>
          )}
        </section>
        {run && <Report run={run} />}
      </div>
    ),
    export: run ? (
      <ExportPane run={run} busy={busy} start={start} done={done} publishWeb={publishWeb} />
    ) : (
      <p className="fly-empty">Chưa có kết quả để xuất. Chạy Quy trình → Căn ảnh… trước.</p>
    ),
    photo: current ? (
      <Preview
        key={selected}
        photo={current}
        index={selected}
        tools={photoTools}
        marks={gcp ? params.marks : []}
        place={
          placing && canPlace
            ? (x, y) => {
                const marks = params.marks.slice();
                marks[mark] = {
                  ...m,
                  observations: [...m.observations.filter(([i]) => i !== selected), [selected, x, y]],
                };
                change({ ...params, marks });
              }
            : undefined
        }
      />
    ) : (
      startPage
    ),
    model: run && <ModelView key={run.report.id} run={run} />,
    ortho: run && ortho && (
      <OrthoView
        actions={!native && run.webOrtho && run.report.fit.epsg && run.report.status==='complete' ?
          <MapArchive quick run={run} busy={busy} publishWeb={publishWeb} done={done} /> : undefined}
        key={run.report.id}
        run={run}
        photos={photos}
        revise={!native && !busy && browserModel.current ? (q) => void web('ortho', undefined, q) : undefined}
      />
    ),
    dem: run && dem && <DemView key={run.report.id} run={run} />,
  };
  const qualityRun = (field: Stage, q: Quality) => {
    setDialog(undefined);
    if (native) void process(field === 'dense' ? 'dense' : field);
    else void web(field, undefined, q);
  };
  return (
    <section
      className="ov-fly"
      data-over={over}
      aria-label="OpenViệt Flycam"
      onDragOver={(e) => {
        // Dockview tab drags carry no files and must not light up the drop zone.
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        drag(!busy);
      }}
      onDragLeave={() => drag(false)}
      onDrop={(e) => {
        e.preventDefault();
        drag(false);
        // SPEC 117 FR-1171: handles can only be asked for during the drop event itself. Windows keeps
        // the plain files, which carry their disk path.
        const plain = Array.from(e.dataTransfer.files),
          items = [...e.dataTransfer.items].filter((i) => i.kind === 'file') as (DataTransferItem & {
            getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
          })[];
        if (native || !items.length || !items.every((i) => i.getAsFileSystemHandle)) return void add(plain);
        void dropped(items.map((i) => i.getAsFileSystemHandle!())).then(
          (p) => (p ? add(p.files, false, p.refs) : add(plain)),
          (err) => say(friendlyError(err)),
        );
      }}
    >
      <input
        hidden
        type="file"
        multiple
        accept="image/jpeg,.jpg,.jpeg"
        ref={input}
        aria-label="Chọn ảnh JPEG"
        onChange={(e) => {
          void add(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <input
        hidden
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        aria-label="Thư mục ảnh"
        ref={directory}
        onChange={(e) => {
          void add(e.currentTarget.files, true);
          e.currentTarget.value = '';
        }}
      />
      <input
        hidden
        type="file"
        multiple
        {...{ webkitdirectory: '' }}
        aria-label="Thư mục ảnh gốc"
        ref={again}
        onChange={(e) => {
          void repick({ files: Array.from(e.currentTarget.files || []), refs: new Map() });
          e.currentTarget.value = '';
        }}
      />
      {[folder, output].map((ref, i) => (
        <input
          key={i}
          hidden
          ref={ref}
          type="file"
          multiple
          {...{ webkitdirectory: '' }}
          aria-label={i ? 'Thư mục kết quả' : 'Thư mục dự án'}
          onChange={(e) => {
            void load(Array.from(e.currentTarget.files || []), !!i);
            e.currentTarget.value = '';
          }}
        />
      ))}
      <header className="ovg-desktop fly-chrome">
        <div className="ovg-command-line">
          <Menubar items={menus} label="Trình đơn Flycam" />
          {current && (
            <input
              ref={title}
              aria-label="Tên dự án"
              className="fly-title"
              disabled={busy}
              value={params.name}
              onChange={(e) => change({ ...params, name: e.target.value })}
            />
          )}
        </div>
        <div className="ovg-tools-row">
          <Toolbar
            label="Thanh công cụ Flycam"
            groups={[
              ['Quy trình', [steps[0], processPhotos, ...resume, steps[steps.length - 1], settings]],
              ...(run ? [['Chế độ xem', docs.filter((a) => !a.off)] as [string, Action[]]] : []),
            ]}
          />
          <div role="status" className="fly-status" data-busy={busy} title={state?.label ?? notice}>
            {state ? (
              <>
                <progress value={state.percent} max={100} aria-label="Tiến độ" />
                <span>{state.label}</span>
                {processing && !native && <small>{Math.floor(state.percent)}%</small>}
                {processing ? (
                  <button type="button" onClick={stopAction.run}>
                    Dừng
                  </button>
                ) : (
                  state.label.startsWith('Kiểm tra ảnh') && (
                    <button
                      type="button"
                      onClick={() => {
                        batch.current++;
                        done('Đã hủy thêm ảnh.');
                      }}
                    >
                      Hủy
                    </button>
                  )
                )}
              </>
            ) : (
              <span>{notice}</span>
            )}
          </div>
          {need && !busy && (
            <Button
              type="primary"
              size="small"
              onClick={() => void (need.e.ask.length ? grant(need.e.ask).then(() => retry()) : repick())}
            >
              {need.e.ask.length ? 'Cho phép đọc ảnh gốc' : 'Chọn lại thư mục ảnh'}
            </Button>
          )}
        </div>
      </header>
      {processing && state && !native && (
        <FlightProgress profile={params.profile} state={state} cancel={() => stop.current?.abort()} />
      )}
      <FlySpace slots={slots} space={space} />
      {current && showReport && (
        <Suspense fallback={<span role="status">Đang mở báo cáo…</span>}>
          <SurveyReport
            photos={photos}
            selected={selected}
            select={(i) => {
              filterBy('Tất cả');
              select(i);
            }}
            close={() => review(false)}
          />
        </Suspense>
      )}
      {picker && (
        <Dialog title="Chạy tiếp" onClose={() => setPicker(false)}
          footer={<Button onClick={() => setPicker(false)}>Đóng</Button>}>
          <Recovery owner={owner} busy={busy} picker onOpen={(job) => {
            if (photos.length && !confirm('Thay bộ ảnh đang mở bằng bản tự lưu này? Thay đổi chưa lưu sẽ mất.')) return;
            setPicker(false);
            void web(job.phase, job);
          }} />
        </Dialog>
      )}
      {dialog === 'align' && (
        <Dialog
          title={basic ? "Xử lý ảnh" : "Cài đặt"}
          onClose={() => setDialog(undefined)}
          footer={
            <>
              {basic ? (
                <>
                  <Button onClick={() => setBasic(false)}>Cài đặt nâng cao</Button>
                  <Button type="primary" data-autofocus disabled={unavailable}
                    onClick={() => applySettings(pendingSettings.profile.stage === 'align' ? 'align' : 'auto')}>
                    Bắt đầu
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={() => setBasic(true)}>Cơ bản</Button>
                  <Button disabled={busy} onClick={() => applySettings()}>Áp dụng</Button>
                  <Button disabled={unavailable} onClick={() => applySettings('align')}>Căn ảnh</Button>
                  {pendingSettings.profile.stage === 'full' && (
                    <Button type="primary" disabled={unavailable} onClick={() => applySettings('auto')}>Chạy tự động</Button>
                  )}
                </>
              )}
            </>
          }
        >
          <p className="fly-readiness" data-blocked={unavailable}>{summary}</p>
          <fieldset disabled={busy} className="fly-pane">
            {basic ? <BasicSettings params={pendingSettings} change={setDraft} gps={check.gps} /> : <>
            {!native && (() => {
              const s=pendingSettings.profile.survey ?? {};
              const automatic=s.auto ?? (s.rows===undefined && s.ai===undefined);
              const update=(patch:typeof s)=>setDraft({...pendingSettings,profile:{...pendingSettings.profile,survey:{...s,...patch}}});
              return <div className="fly-form fly-storage">
                <h3>WebSfM · Đo đạc</h3>
                <label className="fly-check"><input type="checkbox" checked={automatic} onChange={e=>update({auto:e.target.checked})}/>Tự tối ưu theo ảnh và phần cứng</label>
                {automatic && <small>Thử tối đa 6 ảnh. Chỉ thử LightGlue khi cần và có GPU phù hợp. GSD 0 theo độ phân giải ảnh trong giới hạn máy.</small>}
                <label className="fly-check"><input type="checkbox" disabled={automatic} checked={!automatic && !!s.rows} onChange={e=>update({rows:e.target.checked})}/>Hàng cây · lọc ghép sai và bình sai kỹ</label>
                <label className="fly-check"><input type="checkbox" checked={!!s.strict} onChange={e=>update({strict:e.target.checked})}/>Yêu cầu RTK Fixed và sai số XYZ trên mọi ảnh</label>
                <label>Ghép điểm<select disabled={automatic} aria-label="Ghép điểm WebSfM" value={automatic?'auto':s.ai??'off'} onChange={e=>update({ai:e.target.value as typeof s.ai})}>
                  {automatic && <option value="auto">Tự đánh giá</option>}
                  <option value="off">SIFT · mặc định</option>
                  <option value="sift">SIFT + LightGlue</option>
                  <option value="disk">DISK + LightGlue</option>
                  <option value="aliked">ALIKED + LightGlue</option>
                </select></label>
                {!automatic && s.ai && s.ai!=='off' && <small>LightGlue tải khoảng 50 MB lần đầu. Có thể chậm trên CPU.</small>}
                <label>Đường nối Ortho<select value={s.seam??'graphcut'} onChange={e=>update({seam:e.target.value as typeof s.seam})}>
                  <option value="graphcut">Graph Cut · theo màu và góc chụp</option><option value="nadir">Ưu tiên ảnh thẳng đứng</option>
                </select></label>
                <label>GSD Ortho (cm/px, 0 tự động)<input type="number" min="0" max="1000" step="0.1" value={s.cm??0} onChange={e=>update({cm:Number(e.target.value)})}/></label>
                <label className="fly-check"><input type="checkbox" checked={s.balance!==false} onChange={e=>update({balance:e.target.checked})}/>Cân màu Ortho</label>
              </div>;
            })()}
            {!native && <div className="fly-form fly-storage">
              <h3>Lưu và chạy tiếp</h3>
              <label className="fly-check"><input type="checkbox" checked={storage.autoSave}
                onChange={e => setStorage({ ...storage, autoSave: e.target.checked })} />Tự lưu trên máy</label>
              {storage.autoSave && (!current || !!unlinked.length) && (
                <label className="fly-check"><input type="checkbox" checked={storage.copy}
                  onChange={e => setStorage({ ...storage, copy: e.target.checked })} />Chép ảnh vào trình duyệt</label>
              )}
              {(!current || !unlinked.length) && (
                <label className="fly-check"><input type="checkbox" checked={storage.bundle}
                  onChange={e => setStorage({ ...storage, bundle: e.target.checked })} />Chép ảnh vào dự án</label>
              )}
              <small>{storage.autoSave ? 'Ảnh chưa chép có thể cần chọn lại thư mục khi mở lại trang.' : 'Đóng trang sẽ mất tiến độ mới.'}</small>
            </div>}
            <Settings
              qualityChange={(quality) =>
                setDraft({ ...pendingSettings, profile: { ...pendingSettings.profile, quality } })
              }
              afterChange={(after) => setDraft({ ...pendingSettings, profile: { ...pendingSettings.profile, after } })}
              gps={check.gps}
              params={pendingSettings}
              change={setDraft}
            />
            </>}
          </fieldset>
          {basic && <small>{unavailable ? hint : !storage.autoSave && !native ? 'Tự lưu đang tắt.' : ''}</small>}
        </Dialog>
      )}
      {run && dialog && dialog !== 'align' && (
        <QualityStep
          key={dialog}
          field={dialog}
          run={run}
          busy={busy}
          quality={params.profile.quality ?? original}
          off={rerun(stepOf(dialog === 'dense' ? 'Điểm dày' : dialog === 'dem' ? 'Tạo DEM' : 'Tạo Ortho'))}
          onClose={() => setDialog(undefined)}
          onRun={(q) => qualityRun(dialog, q)}
        />
      )}
    </section>
  );
}
