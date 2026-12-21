import { useState, useEffect } from 'react';
import { Button } from '@arco-design/web-react';
import { erase, listJobs, size, type Job } from './recovery';
import { friendlyError } from './photos';

export function volume(n: number) {
  return n > 1073741824 ? (n / 1073741824).toFixed(2) + ' GiB' : (n / 1048576).toFixed(1) + ' MiB';
}

export function Recovery({
  owner,
  busy,
  onOpen,
  picker = false,
}: {
  picker?: boolean;
  owner: string;
  busy: boolean;
  onOpen: (job: Job) => void;
}) {
  const [loaded, ready] = useState(false);
  const [jobs, show] = useState<Job[]>([]);
  const [error, warn] = useState('');
  const [removing, removingId] = useState('');
  useEffect(() => {
    let live = true;
    const refresh = () =>
      listJobs(owner)
        .then((rows) => {
          if (live) { show(rows); ready(true); }
        })
        .catch((e) => {
          if (live) warn(friendlyError(e));
        });
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      live = false;
      window.removeEventListener('focus', refresh);
    };
  }, [owner, busy]);
  async function remove(job: Job) {
    if (
      !confirm(
        'Xóa bản tự lưu “' + job.name + '” trên trình duyệt này? Ảnh gốc và bản đồ trên S3 vẫn được giữ.',
      )
    )
      return;
    removingId(job.id);
    warn('');
    try {
      await erase(job);
      show(await listJobs(owner));
    } catch (e) {
      warn(friendlyError(e));
    } finally {
      removingId('');
    }
  }
  if (!jobs.length && !error) return picker ? <p>{loaded ? 'Chưa có bản tự lưu trong trình duyệt này. Bật Tự lưu trên máy trong Cài đặt trước khi chạy.' : 'Đang tìm bản tự lưu…'}</p> : null;
  return (
    <section aria-label="Dự án tự lưu" className="fly-card fly-recovery">
      <header>
        <h2>Dự án trên máy này</h2>
        <small>Khoảng {volume(jobs.reduce((total, j) => total + size(j), 0))}</small>
      </header>
      {error && <div role="alert">{error}</div>}
      {jobs.map((j) => (
        <article key={j.id}>
          <div>
            <strong>{j.name}</strong> · {j.count} ảnh
            <div>{j.label}</div>
            <small>
              {new Date(j.date).toLocaleString('vi-VN')} · {volume(size(j))} · {j.lost ? 'Cần chọn lại ảnh' : j.linked ? 'Ảnh liên kết' : 'Có chép ảnh'}
              {j.durable ? '' : ' · Bộ nhớ tạm'}
            </small>
          </div>
          <span className="fly-actions">
            <Button type="primary" disabled={busy || !!removing} onClick={() => onOpen(j)}>
              {j.complete ? 'Mở kết quả đã lưu' : 'Chạy tiếp'}
            </Button>
            {!picker && <Button status="danger" disabled={busy || !!removing} onClick={() => remove(j)}>
              Xóa bản lưu
            </Button>}
          </span>
        </article>
      ))}
      <small>
        Chỉ trong hồ sơ trình duyệt này. Xóa dữ liệu trang web sẽ mất bản tự lưu. Hãy tải các tệp cần giữ.
      </small>
    </section>
  );
}
