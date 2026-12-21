import { useState, useEffect } from 'react';
import { downloadBlob } from '@openviet-framework/workbench';
import type { Run } from './results';
import type { Upload } from './s3.worker';
import { native, type Progress, type Destination } from './desktop';
export type StartWeb = () => { signal: AbortSignal; progress: (p: Progress) => void };
function publishBrowser(
  run: Run,
  settings: Destination,
  { signal, progress }: ReturnType<StartWeb>,
  archive = false,
) {
  const r = run.report,
    image = run.files.get('ortho.png');
  if (
    !run.webOrtho ||
    r.status !== 'complete' ||
    !r.dense ||
    !r.fit.epsg ||
    !r.grid ||
    !image ||
    !r.files['ortho.png']
  )
    throw Error('Chỉ xuất bình đồ đã định vị và kiểm tra trong phiên.');
  signal.throwIfAborted();
  const worker = new Worker(new URL('./s3.worker.ts', import.meta.url), { type: 'module' });
  const data: Upload = {
    archive,
    settings,
    grid: r.orthoGrid ?? r.grid,
    epsg: r.fit.epsg,
    image,
    digest: r.files['ortho.png'],
  };
  return new Promise<{ blob?: Blob; url: string; uploaded: number; reused: number }>((resolve, reject) => {
    function close() {
      worker.terminate();
      signal.removeEventListener('abort', abort);
    }
    function abort() {
      close();
      reject(
        Error(
          archive ? 'Đã dừng tạo ZIP.' : 'Đã dừng xuất bản. Bấm xuất lại để dùng tiếp các ô đã xác minh.',
        ),
      );
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.progress) return progress(data.progress);
      close();
      if (data.error) reject(Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = () => {
      close();
      reject(Error('Không mở được bộ xuất bản. Kiểm tra kết nối.'));
    };
    worker.postMessage(data);
  });
}
const empty: Destination = {
  endpoint: '',
  region: 'us-east-1',
  bucket: '',
  prefix: 'flycam',
  web: '',
  pathStyle: false,
  minZoom: 14,
  maxZoom: 20,
  quality: 88,
  access: '',
  secret: '',
  token: '',
  remember: false,
};
export function MapArchive({
  run,
  busy,
  publishWeb,
  done,
}: {
  run: Run;
  busy: boolean;
  publishWeb: StartWeb;
  done: (s: string) => void;
}) {
  const [zoom, setZoom] = useState(empty.maxZoom);
  const [quality, setQuality] = useState(empty.quality);
  const valid =
    Number.isInteger(zoom) &&
    zoom >= 14 &&
    zoom <= 24 &&
    Number.isInteger(quality) &&
    quality >= 1 &&
    quality <= 100;
  async function save() {
    try {
      const result = await publishBrowser(run, { ...empty, maxZoom: zoom, quality }, publishWeb(), true);
      if (!result.blob?.size) throw Error('Tệp ZIP trống.');
      downloadBlob(result.blob, 'flycam-webp.zip');
      done('Đã tạo ZIP · ' + result.uploaded + ' ô WebP. Giải nén rồi mở index.html.');
    } catch (e) {
      done(String(e));
    }
  }
  return (
    <>
      <button type="button" className="fly-primary" disabled={busy || !valid} onClick={save}>
        Tải ZIP WebP
      </button>
      <small>
        Giải nén rồi mở index.html để xem. Để đưa lên web, chép cả thư mục đã giải nén lên máy chủ tĩnh. Không
        cần tài khoản S3.
      </small>
      <details>
        <summary>
          Tùy chọn ZIP · zoom 14–{zoom} · WebP {quality}%
        </summary>
        <div className="fly-grid">
          <label>
            Zoom cuối của ZIP
            <input
              type="number"
              min={14}
              max={24}
              value={zoom}
              disabled={busy}
              onChange={(e) => setZoom(+e.target.value)}
            />
          </label>
          <label>
            Chất lượng ZIP
            <input
              type="number"
              min={1}
              max={100}
              value={quality}
              disabled={busy}
              onChange={(e) => setQuality(+e.target.value)}
            />
          </label>
        </div>
        <small>
          {valid
            ? 'Zoom cao cho ảnh chi tiết hơn và tăng dung lượng ZIP.'
            : 'Nhập zoom từ 14 đến 24 và chất lượng từ 1 đến 100 bằng số nguyên.'}
        </small>
      </details>
    </>
  );
}

export function Publish({
  run,
  publishWeb,
  busy,
  start,
  done,
}: {
  busy: boolean;
  run: Run;
  publishWeb: StartWeb;
  start: () => void;
  done: (s: string) => void;
}) {
  const [s, set] = useState(empty);
  const [url, link] = useState('');
  useEffect(() => {
    native
      ?.destination()
      .then((value) => {
        if (value) set(value);
      })
      .catch((e) => done(String(e)));
  }, []);
  const field = (key: keyof Destination, title: string, kind = 'text') => (
    <label>
      {title}
      <input
        type={kind}
        autoComplete="off"
        value={String(s[key])}
        onChange={(e) =>
          set({
            ...s,
            ...(key === 'endpoint' ? { access: '', secret: '', token: '' } : {}),
            [key]: kind === 'number' ? +e.target.value : e.target.value,
          })
        }
      />
    </label>
  );
  const missing = [
    !s.bucket && 'Bucket',
    !s.prefix && 'Thư mục',
    !s.web && 'URL gốc',
    !s.access && 'Access key',
    !s.secret && 'Secret key',
  ].filter(Boolean);
  async function publish() {
    if (native) start();
    link('');
    try {
      if (!native) {
        const { url, uploaded, reused } = await publishBrowser(run, s, publishWeb());
        link(url);
        done(
          'Đã ghi S3 · ' + uploaded + ' ô mới · dùng lại ' + reused + ' ô. Kiểm tra quyền xem tại URL web.',
        );
        return;
      }
      const result = await native.publish(s);
      link(result);
      done('Đã ghi S3. Kiểm tra quyền xem tại URL web.');
    } catch (e) {
      done(String(e));
    }
  }
  return (
    <div className="fly-form">
      <h3>Xuất lên máy chủ S3</h3>
      {!native && <MapArchive run={run} busy={busy} publishWeb={publishWeb} done={done} />}
      {!native && (
        <small>Khóa chỉ dùng khi bảng này mở. Ưu tiên khóa tạm thời, giới hạn vào thư mục bản đồ.</small>
      )}
      <fieldset disabled={busy} style={{ display: 'contents' }}>
        {field('endpoint', 'Endpoint HTTPS · để trống nếu dùng AWS')}
        <div className="fly-grid">
          {field('region', 'Vùng')}
          {field('bucket', 'Bucket')}
        </div>
        {field('prefix', 'Thư mục bản đồ riêng')}
        {field('web', 'URL gốc phục vụ bucket (HTTPS)')}
        <label className="fly-check">
          <input
            type="checkbox"
            checked={s.pathStyle}
            onChange={(e) => set({ ...s, pathStyle: e.target.checked })}
          />
          Địa chỉ dạng đường dẫn
        </label>
        {field('access', 'Access key', 'password')}
        {field('secret', 'Secret key', 'password')}
        {field('token', 'Session token (nếu có)', 'password')}
        {native ? (
          <label className="fly-check">
            <input
              type="checkbox"
              checked={s.remember}
              onChange={(e) => set({ ...s, remember: e.target.checked })}
            />
            Lưu khóa với bảo vệ của hệ điều hành
          </label>
        ) : (
          <details>
            <summary>Cấu hình CORS của kho S3</summary>
            <p>
              Cho phép nguồn {location.origin} dùng HEAD và PUT. Hiển thị ETag, x-amz-meta-sha256 và
              x-amz-meta-publisher.
            </p>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    JSON.stringify(
                      [
                        {
                          AllowedOrigins: [location.origin],
                          AllowedMethods: ['HEAD', 'PUT'],
                          AllowedHeaders: ['*'],
                          ExposeHeaders: ['ETag', 'x-amz-meta-sha256', 'x-amz-meta-publisher'],
                          MaxAgeSeconds: 300,
                        },
                      ],
                      null,
                      2,
                    ),
                  );
                  done('Đã sao chép quy tắc. Ghép với CORS hiện có của bucket.');
                } catch {
                  done('Không có quyền sao chép. Kiểm tra quyền trình duyệt.');
                }
              }}
            >
              Sao chép quy tắc CORS
            </button>
          </details>
        )}
        <div className="fly-grid">
          {field('minZoom', 'Zoom từ', 'number')}
          {field('maxZoom', 'Đến', 'number')}
          {field('quality', 'WebP (1–100)', 'number')}
        </div>
        <p>Chỉ gửi ô ảnh, thông tin bản đồ và trang xem. Quyền đọc và tên miền do chủ kho quản lý.</p>
        {missing.length > 0 && <small>Cần nhập để gửi lên S3 · {missing.join(', ')}</small>}
        <strong>
          s3://{s.bucket}/{s.prefix}/index.html
        </strong>
        <button className="fly-primary" disabled={busy || missing.length > 0} onClick={publish}>
          Xuất bản WebP lên S3
        </button>
        <button
          disabled={busy}
          onClick={async () => {
            try {
              await native?.forget();
              set(empty);
              link('');
            } catch (e) {
              done(String(e));
            }
          }}
        >
          Xóa cấu hình
        </button>
      </fieldset>
      {url && (
        <label>
          Đường dẫn bản đồ
          {!native && (
            <a href={url} target="_blank" rel="noopener noreferrer">
              Mở bản đồ
            </a>
          )}
          <input readOnly onFocus={(e) => e.target.select()} value={url} />
        </label>
      )}
    </div>
  );
}
