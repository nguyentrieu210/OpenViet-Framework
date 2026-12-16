import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import {
  IconCloud,
  IconDownload,
  IconImage,
  IconLocation,
  IconClose,
  IconLeft,
  IconRight,
} from '@arco-design/web-react/icon';
import { Recovery, volume } from './SavedFlights';
import { begin, exclusive, reopen, type Phase, type Job } from './recovery';
import { useIdentity, downloadBlob } from '@openviet-framework/workbench';
import {
  orderedFlight,
  readiness,
  friendlyError,
  hash,
  inspectPhoto,
  photoName,
  photoPoints,
  photoStatus,
  type Photo,
} from './photos';
import { native, type Progress } from './desktop';
import { defaults, filesByName, openProject, saveProject, type Params, type Snapshot } from './project';
import { Settings, WebStageBar } from './Settings';
import { original, type Quality } from './quality';
import { Survey } from './Survey';
import { Results } from './Results';
import { parseResult, type Run } from './results';
import type { Marker } from './survey';
import { ProjectTree, Film, type Tab } from './Workspace';
import './flycam.css';

const SurveyReport = lazy(() => import('./SurveyReport'));
const windowsZip = '/downloads/flycam/OpenViet-Flycam-Windows-x64.zip';

function Preview({
  photo,
  marks,
  index,
  place,
}: {
  photo: Photo;
  marks: Marker[];
  index: number;
  place?: (x: number, y: number) => void;
}) {
  const { file, position } = photo;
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
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file, photo.link]);
  return (
    <figure>
      <div className="ov-fly-image" data-zoom={zoom > 1}>
        <div className="fly-frame" style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
          {failed
            ? 'Không xem được ảnh này.'
            : url && (
                <img
                  alt={photoName(photo)}
                  src={url}
                  style={{ cursor: place ? 'crosshair' : 'default' }}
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
          {!failed && (
            <svg aria-hidden="true" viewBox={'0 0 ' + dims.join(' ')}>
              {marks.map((m) => {
                const v = m.observations.find(([i]) => i === index);
                if (!v) return null;
                const a = dims[0] / 100;
                return (
                  <g
                    key={m.id}
                    transform={'translate(' + v[1] + ',' + v[2] + ')'}
                    fill={m.role === 'check' ? '#ffe269' : '#68ffcd'}
                    stroke="#10334a"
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
        <div className="fly-actions">
          <strong>{photoName(photo)}</strong>
          <button onClick={() => scale(Math.min(8, zoom * 2))}>+</button>
          <button onClick={() => scale(Math.max(1, zoom / 2))}>−</button>
          {photo.duplicateOf != null && (
            <small>Trùng ảnh số {photo.duplicateOf + 1} · bỏ qua khi xử lý</small>
          )}
        </div>
        <span>
          {[
            photo.camera,
            photo.captured,
            pixels,
            ((photo.link?.size ?? file.size) / 1024 ** 2).toLocaleString('vi-VN', {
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

function Terrain() {
  const project = (x: number, y: number) => {
    const summit = (a: number, b: number, spread: number) =>
      Math.exp(-((x - a) ** 2 + (y - b) ** 2) / spread);
    const z = 65 * summit(5, 10, 21) + 40 * summit(13, 7, 13) + 17 * summit(12, 14, 8);
    return [160 + (x - y) * 8, 91 + (x + y - 16) * 3.5 - z].join(',');
  };
  const indices = Array.from({ length: 17 }, (_, i) => i);
  return (
    <svg className="fly-terrain" viewBox="0 0 320 170" aria-hidden="true">
      <g stroke="currentColor" strokeLinejoin="round" strokeWidth="1.15">
        {indices.slice(0, -1).map((j) => (
          <polygon
            key={j}
            fill="var(--surface-card)"
            points={[
              ...indices.map((i) => project(i, j)),
              ...indices.map((i) => project(16 - i, j + 1)),
            ].join(' ')}
          />
        ))}
        {indices.map((i) => (
          <polyline key={i} points={indices.map((j) => project(i, j)).join(' ')} fill="none" opacity=".65" />
        ))}
      </g>
      <path
        d="M25 62V39H48M272 39H295V62M295 112V135H272M48 135H25V112"
        stroke="currentColor"
        fill="none"
        strokeWidth="3"
      />
      <path d="M160 9L160 30M149 19.5H171" stroke="#e68e2c" strokeWidth="3" />
    </svg>
  );
}

type Props = { active: boolean; onCloud?: () => void; onMap?: (file: File) => void };
export default function HostedFlycam(props: Props) {
  return props.onCloud ? <AccountFlycam {...props} /> : <Workspace {...props} owner="standalone" />;
}
function AccountFlycam(props: Props) {
  const { principal, serverUrl } = useIdentity();
  if (!principal) return null;
  const owner = JSON.stringify([serverUrl, principal.tenant_id, principal.user_id]);
  return <Workspace key={owner} {...props} owner={owner} />;
}
function Workspace({ active, onCloud, onMap, owner }: Props & { owner: string }) {
  const checkpoint = useRef<Job | undefined>(undefined);
  const [autoSave, setAutoSave] = useState(!native);
  const [pending, setPending] = useState<Phase>();
  const input = useRef<HTMLInputElement>(null),
    directory = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null),
    output = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null),
    batch = useRef(0);
  const [showReport, review] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selected, select] = useState(0),
    [mark, chooseMark] = useState(0);
  const [filter, filterBy] = useState('Tất cả');
  const [notice, say] = useState(''),
    [over, drag] = useState(false);
  const [tab, go] = useState<Tab>('Ảnh');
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
  const [stage, setStage] = useState(2);
  const [editing, editStep] = useState(false);
  const [working, setWorking] = useState(0);
  const step = working || (tab === 'Kết quả' ? stage : tab === 'Xử lý' ? 2 : 1);
  const mapped = !!run?.report.fit.epsg && run.report.status === 'complete';
  const dem = run?.files.has('dsm.png') || run?.files.has('dtm.png');
  const ortho = run?.files.has('ortho.png');
  const workflow = native
    ? ['Chọn ảnh', 'Căn ảnh', 'Tạo DEM', 'Tạo Ortho', 'Xuất']
    : ['Chọn ảnh', 'Căn ảnh', 'Điểm dày', 'Tạo DEM', 'Tạo Ortho', 'Xuất'];
  function canVisit(n: number) {
    if (busy) return false;
    if (!photos.length) return n === 1;
    if (!native) {
      if (n === 3)
        return !!run?.report.dense || (!!browserModel.current && run?.report.status === 'complete');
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
  function visit(n: number) {
    if (!canVisit(n)) return;
    if (n === 1) return photos.length ? go('Ảnh') : input.current?.click();
    if (n === 2) return go('Xử lý');
    if (!native) {
      setStage(n);
      editStep(n >= 3 && n <= 5);
      go('Kết quả');
      return;
    }
    if (n === 3 && !dem) return void process('dem');
    if (n === 4 && !ortho) return void process('ortho');
    setStage(n);
    go('Kết quả');
  }

  function done(msg: string) {
    stop.current = undefined;
    setWorking(0);
    executing(false);
    progress(undefined);
    say(friendlyError(msg));
  }
  function start() {
    executing(true);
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
  function qualityChange(quality: Quality) {
    // Alignment depends on the images, poses and markers, not the later output sizes.
    setParams({ ...params, profile: { ...params.profile, quality } });
    save(undefined);
    result(undefined);
    setPending(undefined);
    say('');
  }
  function change(p: Params) {
    detach();
    browserModel.current = undefined;
    setParams(p);
    save(undefined);
    result(undefined);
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
  const visible = photos
    .map((_, i) => i)
    .filter((i) => filter === 'Tất cả' || photoStatus(photos[i]) === filter);
  const pos = visible.indexOf(selected);
  useEffect(() => {
    list.current?.children[pos]?.scrollIntoView({ block: 'nearest' });
  }, [pos, active, tab]);
  function reset() {
    batch.current++;
    review(false);
    setPhotos([]);
    select(0);
    filterBy('Tất cả');
    go('Ảnh');
    setStage(2);
    editStep(false);
    chooseMark(0);
    change(defaults);
    done('');
  }
  async function add(files: FileList | null, fromFolder = false) {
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
    const group: Photo[] = [];
    try {
      for (const [i, file] of additions.entries()) {
        progress({
          label: 'Kiểm tra ảnh ' + (i + 1) + '/' + additions.length,
          percent: (100 * i) / additions.length,
        });
        group.push(await inspectPhoto(file, seen, photos.length + i));
        if (token !== batch.current) return;
      }
      setPhotos([...photos, ...group]);
      filterBy('Tất cả');
      go('Ảnh');
      change(
        params === defaults && readiness([...photos, ...group]).gps
          ? { ...params, ref: { ...params.ref, mode: 'gps' } }
          : params,
      );
      done(skipped ? 'Đã bỏ qua ' + skipped + ' tệp khác định dạng.' : '');
    } catch (e) {
      done(friendlyError(e));
    }
  }
  async function load(files: File[], isResult = false) {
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
          setStage(5);
          result({ report: checked, files: previews, local: true });
          go('Kết quả');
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
        setStage(6);
        editStep(false);
        result({ report, files: verified, local: false });
        go('Kết quả');
      } else {
        const opened = await openProject(files, (i) => progress({ label: 'Đọc ảnh ' + (i + 1), percent: 0 }));
        reset();
        setPhotos(opened.photos);
        save(opened.snapshot);
        setParams(opened.params);
      }
      done('');
    } catch (e) {
      done(friendlyError(e));
    }
  }
  async function web(launch: Phase, restore?: Job, choice?: Quality) {
    if (busy) return;
    start();
    setWorking(launch === 'dense' ? 3 : launch === 'dem' ? 4 : launch === 'ortho' ? 5 : 2);
    const abort = (stop.current = new AbortController());
    const old = restore ?? checkpoint.current;
    const cache = !!restore || autoSave;
    const id = old?.id ?? crypto.randomUUID();
    const execute = async () => {
      let input = { photos, params, snapshot };
      const q = params.profile.quality ?? original;
      if (choice && (choice.dense !== q.dense || choice.dem !== q.dem || choice.ortho !== q.ortho)) {
        input = {
          photos,
          params: { ...params, profile: { ...params.profile, quality: choice } },
          snapshot: undefined,
        };
      }
      if (restore) {
        progress({ label: 'Đang mở bản tự lưu', percent: 0 });
        const saved = await reopen(restore, owner);
        abort.signal.throwIfAborted();
        input = { photos: saved.photos, params: saved.params, snapshot: saved.snapshot };
        setPhotos(input.photos);
        setParams(input.params);
        save(input.snapshot);
        select(0);
        go('Xử lý');
        setAutoSave(true);
        browserModel.current = undefined;
        checkpoint.current = restore;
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
        job = restore?.complete ? restore : await begin(owner, launch, input, id, old);
        checkpoint.current = job;
      }
      if (choice && input.params !== params) {
        setParams(input.params);
        save(undefined);
        result(undefined);
        go('Xử lý');
      }
      abort.signal.throwIfAborted();
      const { processBrowser } = await import('./browser');
      const previous = !restore && (!cache || old) ? browserModel.current : undefined;
      const built = await processBrowser(
        input.photos,
        input.params,
        launch,
        input.snapshot,
        abort.signal,
        (update) => {
          if (launch === 'auto' && update.percent < 99)
            setWorking(update.percent >= 86 ? 5 : update.percent >= 85 ? 4 : update.percent >= 70 ? 3 : 2);
          progress(update);
        },
        previous,
        job && { id: job.id, revision: job.revision, owner },
        !!restore?.complete,
        previous && !restore ? run : undefined,
      );
      abort.signal.throwIfAborted();
      browserModel.current = built.model;
      setStage(
        built.run.files.has('ortho.png')
          ? 5
          : built.run.files.has('dsm.png')
            ? 4
            : built.run.report.dense
              ? 3
              : 2,
      );
      editStep(false);
      result(built.run);
      setPending(undefined);
      go('Kết quả');
      done(
        job
          ? (restore?.complete ? 'Đã mở kết quả tự lưu.' : 'Đã tự lưu trên máy.') +
              (job.durable ? '' : ' Trình duyệt có thể dọn dữ liệu khi thiếu chỗ.')
          : '',
      );
    };
    try {
      if (cache) await exclusive(id, execute);
      else await execute();
    } catch (e) {
      if (cache && checkpoint.current && !restore?.complete) setPending(launch);
      done(abort.signal.aborted ? 'Đã dừng. Có thể chạy lại.' : friendlyError(e));
    }
  }
  async function process(launch?: 'dense' | 'auto' | 'align' | 'dem' | 'ortho') {
    if (busy || (launch && blocked)) return;
    try {
      progress({ label: 'Chuẩn bị dự án', percent: 0 });
      if (launch && !native) return web(launch);
      if (launch === 'dense') throw Error('Chọn Chạy tự động để dựng điểm dày.');
      const saved =
        snapshot ||
        (await saveProject(params, photos, (i) =>
          progress({
            label: (native ? 'Liên kết ảnh ' : 'Lưu ảnh ') + (i + 1),
            percent: (100 * i) / photos.length,
          }),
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
      const target = launch === 'dem' ? 3 : launch === 'ortho' ? 4 : 2;
      setWorking(target);
      const { json, previews } = await native.run(id, launch);
      const report = parseResult(json, saved, id);
      const files = new Map(
        Object.entries(previews).map(([name, data]) => [
          name,
          new File([new Uint8Array(data)], name, { type: 'image/png' }),
        ]),
      );
      setStage(report.status !== 'complete' ? 2 : launch === 'auto' && files.has('ortho.png') ? 4 : target);
      result({ report, files, local: true });
      go('Kết quả');
      done('');
    } catch (e) {
      done(friendlyError(e));
    }
  }
  if (!active) return null;
  const current = photos[selected];
  const total = (name: string) => photos.filter((p) => photoStatus(p) === name).length;
  const count = total('GPS');
  const points = () =>
    new File([JSON.stringify(photoPoints(photos))], 'flycam.geojson', { type: 'application/geo+json' });
  const choose = (
    <Button type="primary" icon={<IconImage />} disabled={busy} onClick={() => input.current?.click()}>
      {current ? 'Thêm ảnh' : 'Chọn ảnh'}
    </Button>
  );
  const open = (
    <Button disabled={busy} onClick={() => folder.current?.click()}>
      Mở dự án
    </Button>
  );
  const chooseFolder = (
    <Button disabled={busy} onClick={() => directory.current?.click()}>
      Chọn thư mục
    </Button>
  );
  function move(n: number, focus = false) {
    if (n < 0 || n >= visible.length) return;
    select(visible[n]);
    if (focus) (list.current?.children[n] as HTMLElement)?.focus();
  }
  const m = params.marks[mark];
  return (
    <section
      className="ov-fly"
      data-over={over}
      aria-label="OpenViệt Flycam"
      onDragOver={(e) => {
        e.preventDefault();
        drag(!busy);
      }}
      onDragLeave={() => drag(false)}
      onDrop={(e) => {
        e.preventDefault();
        drag(false);
        void add(e.dataTransfer.files);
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
      <div className="ov-fly-tools">
        <h2>
          <span className="fly-brand" aria-hidden="true">
            ◈
          </span>{' '}
          OpenViệt Flycam
        </h2>
        {current && (
          <input
            aria-label="Tên dự án"
            className="fly-title"
            disabled={busy}
            value={params.name}
            onChange={(e) => change({ ...params, name: e.target.value })}
          />
        )}
        {!native && (
          <div className="fly-downloads">
            <span>Chạy trên web</span>
            <a href={windowsZip} download>
              <IconDownload /> Tải Windows x64
            </a>
            <a href={windowsZip + '.sha256'} download title="Tải mã kiểm tra tệp ZIP">
              SHA-256
            </a>
          </div>
        )}
        {onCloud && (
          <Button icon={<IconCloud />} onClick={onCloud}>
            Tệp ứng dụng
          </Button>
        )}
        {current && (
          <>
            {open}
            {choose}
            {chooseFolder}
            <Button disabled={busy || !!snapshot} onClick={() => process()}>
              Lưu dự án
            </Button>
            <Button disabled={busy || !snapshot} onClick={() => output.current?.click()}>
              Mở kết quả
            </Button>
            <Button
              type="text"
              disabled={busy}
              aria-label="Bỏ bộ ảnh khỏi phiên"
              icon={<IconClose />}
              onClick={() => {
                if (snapshot || checkpoint.current || confirm('Đóng bộ ảnh chưa lưu?')) reset();
              }}
            />
          </>
        )}
      </div>
      <div className="fly-actions fly-tabs">
        <div className="fly-steps" aria-label="Các bước dựng ảnh">
          {workflow.map((title, i) => {
            const complete = (
              native
                ? [!check.missing, !!run, dem, ortho, false]
                : [!check.missing, !!run, !!run?.report.dense, dem, ortho, false]
            )[i];
            return (
              <button
                key={title}
                aria-label={'Bước ' + (i + 1) + ' ' + title}
                data-ready={!!complete}
                aria-current={step === i + 1 ? 'step' : undefined}
                disabled={!canVisit(i + 1)}
                onClick={() => visit(i + 1)}
              >
                <b>{i + 1}</b>
                {title}
              </button>
            );
          })}
        </div>
        <span style={{ flex: 1 }} />
        {!native && current && (
          <>
            <label
              className="fly-autosave"
              title="Khi chạy, lưu ảnh và tiến độ trong hồ sơ trình duyệt này. Đóng bộ ảnh để quản lý các bản lưu."
            >
              <input
                disabled={busy}
                type="checkbox"
                checked={autoSave}
                onChange={(e) => {
                  setAutoSave(e.target.checked);
                  detach();
                }}
              />
              Tự lưu trên máy
            </label>
            {pending && !busy && (
              <Button type="primary" onClick={() => web(pending)}>
                Chạy tiếp
              </Button>
            )}
          </>
        )}
        {current && (
          <>
            <Button disabled={busy} onClick={() => review(true)}>
              Kiểm tra ảnh bay
            </Button>
            <Button
              icon={<IconDownload />}
              disabled={!count || busy}
              onClick={() => downloadBlob(points(), 'flycam.geojson')}
            >
              Xuất GeoJSON ({count})
            </Button>
            {onMap && (
              <Button icon={<IconLocation />} disabled={!count || busy} onClick={() => onMap(points())}>
                Xem trên GIS
              </Button>
            )}
          </>
        )}
      </div>
      {current && tab === 'Kết quả' && run && !native && (
        <WebStageBar
          key={run.report.id + '-' + stage + '-' + editing}
          stage={stage}
          editing={editing}
          run={run}
          busy={busy}
          quality={params.profile.quality ?? original}
          available={!!browserModel.current}
          visit={visit}
          settings={() => go('Xử lý')}
          onRun={(phase, q) => web(phase, undefined, q)}
        />
      )}
      {current && tab === 'Kết quả' && run && native && (
        <div className="fly-checkbar">
          <div>
            <strong>
              {run.report.status === 'rejected'
                ? 'Kiểm tra lại mốc đo'
                : stage === 5
                  ? 'Xuất sản phẩm'
                  : stage === 4
                    ? 'Bình đồ trực giao'
                    : stage === 3
                      ? 'Mô hình độ cao'
                      : run.report.dense
                        ? 'Đã dựng đám mây điểm dày'
                        : 'Đã căn ' + run.report.registered + ' ảnh'}
            </strong>
            <div>
              {stage === 5
                ? native
                  ? 'Chọn tệp ở bên phải để lưu. Bình đồ đã định vị có thể xuất lên WebP và S3.'
                  : 'Tải tệp bên phải hoặc chọn WebP và S3 để xuất bản bình đồ.'
                : !mapped
                  ? run.report.status === 'rejected'
                    ? 'Sai số mốc vượt ngưỡng. Kiểm tra tọa độ và dấu đo trước khi chạy lại.'
                    : 'Chọn nguồn tọa độ ở Mốc đo để tạo bản đồ. Có thể xuất kết quả hiện tại.'
                  : stage === 2
                    ? 'Kiểm tra camera và các điểm liên kết trước khi dựng bề mặt.'
                    : stage === 3
                      ? native
                        ? 'Xem lớp bề mặt và địa hình ước tính trước khi tạo bình đồ.'
                        : 'Kiểm tra DSM và DTM ước tính từ điểm dày trước khi tạo bình đồ.'
                      : 'Kiểm tra độ phủ và đo trên bình đồ trước khi xuất.'}
            </div>
          </div>
          <Button disabled={busy} onClick={() => go('Xử lý')}>
            Thiết lập
          </Button>
          {stage === 2 && mapped && canVisit(3) ? (
            <Button type="primary" onClick={() => visit(3)}>
              Tạo DEM
            </Button>
          ) : stage === 3 && canVisit(4) ? (
            <Button type="primary" onClick={() => visit(4)}>
              Tạo Ortho
            </Button>
          ) : stage !== 5 ? (
            <Button disabled={busy} type="primary" onClick={() => visit(5)}>
              Xuất sản phẩm
            </Button>
          ) : null}
        </div>
      )}
      {current && tab !== 'Kết quả' && (
        <div className="fly-checkbar" data-blocked={blocked}>
          <div>
            <strong>
              {check.valid}/{photos.length} ảnh dùng được
            </strong>
            {!!check.duplicates && <span> · {check.duplicates} trùng</span>}
            {!!check.broken && <span> · {check.broken} không đọc được</span>}
            <div>
              {check.missing
                ? 'Cần thêm ' + check.missing + ' ảnh JPEG khác nhau chụp cùng khu vực.'
                : needGPS
                  ? 'Thiếu vị trí có độ cao. Chọn Đám mây 3D để tiếp tục.'
                  : step === 1
                    ? native
                      ? 'Đọc trực tiếp ảnh gốc. Giữ ảnh ở vị trí hiện tại.'
                      : 'Chọn các ảnh liên tiếp có vùng chồng phủ.'
                    : native
                      ? snapshot
                        ? 'Đã lưu dự án. Có thể chạy lại.'
                        : 'Căn ảnh trước hoặc chạy tự động. Chọn nơi lưu khi được hỏi.'
                      : autoSave
                        ? 'Khi chạy, lưu ' +
                          volume(photos.reduce((n, p) => n + p.file.size, 0)) +
                          ' ảnh và tiến độ trong trình duyệt này.'
                        : 'Tự lưu đang tắt. Đóng trang sẽ mất tiến độ.'}
            </div>
          </div>
          {step === 1 ? (
            <Button type="primary" disabled={busy || !!check.missing} onClick={() => go('Xử lý')}>
              Tiếp tục
            </Button>
          ) : (
            <>
              <Button disabled={busy} onClick={() => go('Ảnh')}>
                Quay lại
              </Button>
              <>
                {params.profile.stage === 'full' && (
                  <Button disabled={busy || blocked} onClick={() => process('auto')}>
                    Chạy tự động
                  </Button>
                )}
                <Button type="primary" disabled={busy || blocked} onClick={() => process('align')}>
                  Căn ảnh
                </Button>
              </>
            </>
          )}
        </div>
      )}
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
      {(notice || state) && (
        <div role="status" className="fly-status">
          {state ? (
            <>
              <progress value={state.percent} max={100} />
              {state.label}
              {processing ? (
                <button onClick={() => (native ? native.cancel() : stop.current?.abort())}>Dừng</button>
              ) : (
                state.label.startsWith('Kiểm tra ảnh') && (
                  <button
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
            notice
          )}
        </div>
      )}
      <div className="fly-desktop">
        <aside>
          <ProjectTree
            name={params.name}
            count={photos.length}
            markers={params.marks.length}
            tab={tab}
            go={go}
            busy={busy}
            ready={!!run}
          />
          {current && (
            <>
              <div className="ov-fly-tools">
                <strong>
                  {photos.length} ảnh · {count} điểm GPS
                </strong>
                <select
                  aria-label="Lọc ảnh"
                  value={filter}
                  onChange={(e) => {
                    if (tab === 'Kết quả') go('Ảnh');
                    const v = e.target.value;
                    filterBy(v);
                    select(v === 'Tất cả' ? 0 : photos.findIndex((p) => photoStatus(p) === v));
                  }}
                >
                  {['Tất cả', 'GPS', 'Thiếu GPS', 'Bản trùng', 'Lỗi'].map((k) => {
                    const n = k === 'Tất cả' ? photos.length : total(k);
                    return (
                      <option key={k} disabled={!n} value={k}>
                        {k} ({n})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div
                className="ov-fly-list"
                ref={list}
                onKeyDown={(e) => {
                  if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                    e.preventDefault();
                    move(pos + (e.key === 'ArrowDown' ? 1 : -1), true);
                  }
                }}
              >
                {visible.map((i) => (
                  <button
                    key={i}
                    tabIndex={i === selected ? 0 : -1}
                    aria-pressed={i === selected}
                    onClick={() => {
                      select(i);
                      if (tab === 'Kết quả') go('Ảnh');
                    }}
                  >
                    <span title={photoName(photos[i])}>
                      {i + 1}. {photoName(photos[i])}
                    </span>
                    <small>{photoStatus(photos[i])}</small>
                  </button>
                ))}
              </div>
              <div className="ov-fly-tools">
                <Button
                  icon={<IconLeft />}
                  aria-label="Ảnh trước"
                  disabled={!pos}
                  onClick={() => move(pos - 1)}
                />
                <span>
                  {pos + 1} / {visible.length}
                </span>
                <Button
                  icon={<IconRight />}
                  aria-label="Ảnh sau"
                  disabled={pos === visible.length - 1}
                  onClick={() => move(pos + 1)}
                />
              </div>
            </>
          )}
        </aside>
        {!current ? (
          <div className="ov-fly-start">
            {!native && <Recovery owner={owner} busy={busy} onOpen={(job) => web(job.phase, job)} />}
            <Terrain />
            <h3>Thêm ảnh vào dự án</h3>
            <p>Kéo thả ảnh JPEG có vùng chồng phủ hoặc chọn cả thư mục.</p>
            <div className="fly-actions">
              {choose}
              {chooseFolder}
              {open}
            </div>
            <small>
              {native
                ? 'Thử nhanh bằng Mở dự án → Du-an-mau.ovfly trong thư mục ứng dụng.'
                : 'Căn ảnh và dựng 3D ngay trên web. Ảnh không tải lên máy chủ.'}
            </small>
          </div>
        ) : tab === 'Kết quả' && run ? (
          <Results
            stage={native || stage < 3 ? stage : stage - 1}
            key={run.report.id + '-' + stage}
            run={run}
            busy={busy}
            start={start}
            publishWeb={publishWeb}
            done={done}
          />
        ) : (
          <div className="ov-fly-main" data-panel={tab !== 'Ảnh'}>
            <Preview
              key={selected}
              photo={current}
              index={selected}
              marks={params.ref.mode === 'gcp' ? params.marks : []}
              place={
                tab === 'Mốc đo' && params.ref.mode === 'gcp' && m && !busy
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
            {tab !== 'Ảnh' && (
              <fieldset disabled={busy} className="fly-side">
                {tab === 'Mốc đo' ? (
                  <Survey
                    params={params}
                    change={change}
                    index={mark}
                    setIndex={chooseMark}
                    photo={selected}
                    notice={say}
                  />
                ) : (
                  <Settings qualityChange={qualityChange} gps={check.gps} params={params} change={change} />
                )}
              </fieldset>
            )}
          </div>
        )}
      </div>
      <Film
        photos={photos}
        visible={visible}
        pos={pos}
        move={(n) => {
          move(n);
          if (tab === 'Kết quả') go('Ảnh');
        }}
      />
    </section>
  );
}
