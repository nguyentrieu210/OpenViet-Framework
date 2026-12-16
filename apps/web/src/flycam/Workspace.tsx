import { useEffect, useState, useRef } from 'react';
import {
  IconFolder,
  IconImage,
  IconLocation,
  IconSettings,
  IconApps,
  IconLeft,
  IconRight,
} from '@arco-design/web-react/icon';
import { photoName, photoStatus, type Photo } from './photos';

export type Tab = 'Ảnh' | 'Mốc đo' | 'Xử lý' | 'Kết quả';
export function ProjectTree({
  name,
  count,
  markers,
  tab,
  go,
  busy,
  ready,
}: {
  name: string;
  count: number;
  markers: number;
  tab: Tab;
  go: (tab: Tab) => void;
  busy: boolean;
  ready: boolean;
}) {
  const items = [
    ['Ảnh', IconImage, count + ' ảnh'],
    ['Mốc đo', IconLocation, markers + ' mốc'],
    ['Xử lý', IconSettings, ''],
    ['Kết quả', IconApps, ready ? '3D' : ''],
  ] as const;
  return (
    <nav className="fly-tree" aria-label="Cây dự án">
      <strong>Không gian làm việc</strong>
      <div title={name}>
        <IconFolder /> {name || 'Dự án mới'}
      </div>
      {items.map(([key, Icon, detail]) => (
        <button
          key={key}
          aria-label={key}
          aria-pressed={tab === key}
          disabled={busy || !count || (key === 'Kết quả' && !ready)}
          onClick={() => go(key)}
        >
          <Icon /> {key} <small>{detail}</small>
        </button>
      ))}
    </nav>
  );
}

function Thumb({ photo }: { photo: Photo }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (photo.unreadable) return;
    if (photo.link) {
      setSrc(photo.link.url);
      return;
    }
    const url = URL.createObjectURL(photo.file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  return photo.unreadable ? <span>Ảnh lỗi</span> : src ? <img src={src} alt="" loading="lazy" /> : null;
}

// Keep only the visible strip mounted, even on long flights.
export function Film({
  photos,
  visible,
  pos,
  move,
}: {
  photos: Photo[];
  visible: number[];
  pos: number;
  move: (index: number) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [perPage, setPerPage] = useState(7);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setPerPage(Math.max(1, Math.floor(entry.contentRect.width / 108))),
    );
    observer.observe(strip.current!);
    return () => observer.disconnect();
  }, []);
  const start = Math.floor(pos / perPage) * perPage;
  return (
    <div className="fly-film" aria-label="Dải ảnh">
      <div>
        <strong>Ảnh chụp</strong>
        <small>{visible.length ? pos + 1 + ' / ' + visible.length : 'Chưa có ảnh'}</small>
      </div>
      {!!visible.length && (
        <button aria-label="Nhóm ảnh trước" disabled={!start} onClick={() => move(start - 1)}>
          <IconLeft />
        </button>
      )}
      <div className="fly-strip" ref={strip}>
        {visible.slice(start, start + perPage).map((i, j) => {
          const photo = photos[i];
          return (
            <button
              key={i}
              title={photoName(photo) + ' · ' + photoStatus(photo)}
              aria-pressed={j + start === pos}
              onClick={() => move(j + start)}
            >
              <Thumb photo={photo} />
              <small>
                {photo.duplicateOf != null ? 'Trùng · ' : ''}
                {photoName(photo)}
              </small>
            </button>
          );
        })}
        {!visible.length && <small>Ảnh bạn chọn sẽ hiện ở đây</small>}
      </div>
      {!!visible.length && (
        <button
          aria-label="Nhóm ảnh sau"
          disabled={start + perPage >= visible.length}
          onClick={() => move(start + perPage)}
        >
          <IconRight />
        </button>
      )}
    </div>
  );
}
