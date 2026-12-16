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
import { downloadBlob } from '@openviet-framework/workbench';
import { hash, inspectPhoto, photoName, photoPoints, photoStatus, type Photo } from './photos';
import { native, type Progress } from './desktop';
import { defaults, filesByName, openProject, saveProject, type Params, type Snapshot } from './project';
import { Settings } from './Settings';
import { Survey } from './Survey';
import { Results } from './Results';
import { parseResult, type Run } from './results';
import type { Marker } from './survey';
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
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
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
            (file.size / 1024 ** 2).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' MiB',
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

type Tab = 'Ảnh' | 'Mốc đo' | 'Xử lý' | 'Kết quả';
export default function HostedFlycam({
  active,
  onCloud,
  onMap,
}: {
  active: boolean;
  onCloud?: () => void;
  onMap?: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null),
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
  const [run, result] = useState<Run>();
  const [state, progress] = useState<Progress>();
  const [processing, executing] = useState(false);
  const busy = !!state;
  function done(msg: string) {
    executing(false);
    progress(undefined);
    say(msg);
  }
  function start() {
    executing(true);
    progress({ label: 'Đang chuẩn bị', percent: 0 });
    say('');
  }
  function change(p: Params) {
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
    chooseMark(0);
    change(defaults);
    done('');
  }
  async function add(files: FileList | null) {
    if (!files?.length || busy) return;
    const additions = Array.from(files).filter((f) => /\.jpe?g$/i.test(f.name) || f.type === 'image/jpeg');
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
      change(params);
      done(skipped ? 'Đã bỏ qua ' + skipped + ' tệp khác định dạng.' : '');
    } catch (e) {
      done(String(e));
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
          result({ report: checked, files: previews, local: true });
          go('Kết quả');
          done('');
          return;
        }
        for (const [name, expected] of Object.entries(report.files)) {
          const f = tree.get(name);
          if (!f || (await hash(f)) !== expected) throw Error('Thiếu hoặc sai tệp ' + name);
        }
        result({ report, files: tree, local: false });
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
      done(String(e));
    }
  }
  async function process(launch = false) {
    if (busy) return;
    try {
      progress({ label: 'Chuẩn bị dự án', percent: 0 });
      const saved =
        snapshot ||
        (await saveProject(params, photos, (i) =>
          progress({ label: 'Lưu ảnh ' + (i + 1), percent: (100 * i) / photos.length }),
        ));
      if (!saved) {
        done('Đã hủy lưu.');
        return;
      }
      save(saved);
      if (!launch || !native) {
        done('Đã lưu dự án .ovfly' + (native ? '' : '. Dùng bản Windows để chạy COLMAP.'));
        return;
      }
      start();
      const id = crypto.randomUUID();
      const { json, previews } = await native.run(id);
      const report = parseResult(json, saved, id);
      const files = new Map(
        Object.entries(previews).map(([name, data]) => [
          name,
          new File([new Uint8Array(data)], name, { type: 'image/png' }),
        ]),
      );
      result({ report, files, local: true });
      go('Kết quả');
      done('');
    } catch (e) {
      done(String(e));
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
            <a href={windowsZip} download><IconDownload /> Tải Windows x64</a>
            <a href={windowsZip + '.sha256'} download title="Tải mã kiểm tra tệp ZIP">SHA-256</a>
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
            <Button disabled={busy || !!snapshot} onClick={() => process()}>
              Lưu dự án
            </Button>
            <Button disabled={busy || !snapshot} onClick={() => output.current?.click()}>
              Mở kết quả
            </Button>
            {native && (
              <Button type="primary" disabled={busy || photos.length < 3} onClick={() => process(true)}>
                Chạy COLMAP
              </Button>
            )}
            <Button
              type="text"
              disabled={busy}
              aria-label="Bỏ bộ ảnh khỏi phiên"
              icon={<IconClose />}
              onClick={() => {
                if (snapshot || confirm('Đóng bộ ảnh chưa lưu?')) reset();
              }}
            />
          </>
        )}
      </div>
      {current && (
        <div className="fly-actions fly-tabs">
          {(['Ảnh', 'Mốc đo', 'Xử lý', 'Kết quả'] as Tab[]).map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              disabled={busy || (t === 'Kết quả' && !run)}
              onClick={() => go(t)}
            >
              {t}
            </button>
          ))}
          <span style={{ flex: 1 }} />
          <Button disabled={busy} onClick={() => review(true)}>Kiểm tra ảnh bay</Button>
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
        </div>
      )}
      {current && showReport && (
        <Suspense fallback={<span role="status">Đang mở báo cáo…</span>}>
          <SurveyReport photos={photos} selected={selected} select={(i) => {
            filterBy('Tất cả');
            select(i);
          }} close={() => review(false)} />
        </Suspense>
      )}
      {(notice || state) && (
        <div role="status" className="fly-status">
          {state ? (
            <>
              <progress value={state.percent} max={100} />
              {state.label}
              {processing ? (
                <button onClick={() => native?.cancel()}>Dừng</button>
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
      {!current ? (
        <div className="ov-fly-start">
          <Terrain />
          <h3>Kéo thả bộ ảnh khảo sát vào đây</h3>
          <p>Đọc ảnh JPEG, đánh dấu mốc và dựng bản đồ từ ảnh bay.</p>
          <div className="fly-actions">
            {choose}
            {open}
          </div>
          <small>
            Ảnh ở trên máy của bạn.{' '}
            {native ? 'Xử lý ngoại tuyến bằng COLMAP.' : 'Mở dự án bằng bản Windows để chạy COLMAP.'}
          </small>
        </div>
      ) : tab === 'Kết quả' && run ? (
        <Results key={run.report.id} run={run} busy={busy} start={start} done={done} />
      ) : (
        <div className="ov-fly-main" data-panel={tab !== 'Ảnh'}>
          <aside>
            <div className="ov-fly-tools">
              <strong>
                {photos.length} ảnh · {count} điểm GPS
              </strong>
              <select
                aria-label="Lọc ảnh"
                value={filter}
                onChange={(e) => {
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
                  onClick={() => select(i)}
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
          </aside>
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
                <Settings params={params} change={change} />
              )}
            </fieldset>
          )}
        </div>
      )}
    </section>
  );
}
