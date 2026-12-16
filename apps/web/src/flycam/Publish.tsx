import { useState, useEffect } from 'react';
import { native, type Destination } from './desktop';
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
export function Publish({
  busy,
  start,
  done,
}: {
  busy: boolean;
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
  async function publish() {
    start();
    link('');
    try {
      const result = await native!.publish(s);
      link(result);
      done('Đã ghi S3. Kiểm tra quyền xem tại URL web.');
    } catch (e) {
      done(String(e));
    }
  }
  return (
    <div className="fly-form">
      <h3>Đích xuất bản</h3>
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
      <label className="fly-check">
        <input
          type="checkbox"
          checked={s.remember}
          onChange={(e) => set({ ...s, remember: e.target.checked })}
        />
        Lưu khóa với bảo vệ của hệ điều hành
      </label>
      <div className="fly-grid">
        {field('minZoom', 'Zoom từ', 'number')}
        {field('maxZoom', 'Đến', 'number')}
        {field('quality', 'WebP (1–100)', 'number')}
      </div>
      <p>Chỉ gửi ô ảnh, thông tin bản đồ và trang xem. Quyền đọc và tên miền do chủ kho quản lý.</p>
      <strong>
        s3://{s.bucket}/{s.prefix}/index.html
      </strong>
      <button
        className="fly-primary"
        disabled={busy || !s.access || !s.secret || !s.bucket || !s.web || !s.prefix}
        onClick={publish}
      >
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
      {url && (
        <label>
          Đường dẫn bản đồ
          <input readOnly onFocus={(e) => e.target.select()} value={url} />
        </label>
      )}
    </div>
  );
}
