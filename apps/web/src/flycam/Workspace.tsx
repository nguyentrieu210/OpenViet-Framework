import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ToolIcon, type Glyph } from '@openviet-framework/workbench/gis/map';
import { photoName, photoStatus, thumbOf, type Photo } from './photos';
import { MenuItem, type Action } from './Chrome';

export type Tone = 'done' | 'running' | 'ready' | 'locked' | 'stale' | 'error' | 'empty';
export type TreeNode = { id: string; label: string; glyph: Glyph; state: string; tone: Tone; open: () => void; menu: Action[] };

// Workspace tree: one root (the flight) and one row per data block, each with its step state.
export function Tree({ name, nodes }: { name: string; nodes: TreeNode[] }) {
  const ref = useRef<HTMLUListElement>(null);
  const [focus, setFocus] = useState(0);
  const [menu, setMenu] = useState<{ node: TreeNode; x: number; y: number }>();
  const items = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role=treeitem]') ?? []);
  useEffect(() => {
    if (!menu) return;
    ref.current?.parentElement?.querySelector<HTMLElement>('.fly-context [role=menuitem]')?.focus();
    const outside = (e: Event) => {
      if (!(e.target as Element).closest?.('.fly-context')) setMenu(undefined);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  function go(n: number) {
    const list = items();
    const next = Math.max(0, Math.min(list.length - 1, n));
    setFocus(next);
    list[next]?.focus();
  }
  function key(e: KeyboardEvent<HTMLElement>, n: number, node?: TreeNode) {
    const map: Record<string, number> = { ArrowDown: n + 1, ArrowUp: n - 1, Home: 0, End: nodes.length, ArrowLeft: 0, ArrowRight: n ? n : 1 };
    if (e.key in map) {
      e.preventDefault();
      e.stopPropagation();
      go(map[e.key]);
    } else if ((e.key === 'Enter' || e.key === ' ') && node) {
      e.preventDefault();
      node.open();
    } else if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && node) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      setMenu({ node, x: r.left + 24, y: r.bottom });
    }
  }
  const close = () => {
    setMenu(undefined);
    items()[focus]?.focus();
  };
  return (
    <div className="fly-tree">
      <ul ref={ref} role="tree" aria-label="Không gian làm việc">
        <li
          role="treeitem"
          aria-expanded="true"
          aria-label={name || 'Dự án mới'}
          aria-level={1}
          aria-selected={focus === 0}
          tabIndex={focus === 0 ? 0 : -1}
          onFocus={(e) => e.target === e.currentTarget && setFocus(0)}
          onKeyDown={(e) => e.target === e.currentTarget && key(e, 0)}
        >
          <span className="fly-node" title={name}>
            <ToolIcon name="open" />
            <strong>{name || 'Dự án mới'}</strong>
          </span>
          <ul role="group">
            {nodes.map((node, i) => (
              <li
                key={node.id}
                role="treeitem"
                aria-level={2}
                aria-selected={focus === i + 1}
                tabIndex={focus === i + 1 ? 0 : -1}
                data-tone={node.tone}
                onFocus={() => setFocus(i + 1)}
                onKeyDown={(e) => key(e, i + 1, node)}
                onDoubleClick={node.open}
                onClick={node.open}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setFocus(i + 1);
                  setMenu({ node, x: e.clientX, y: e.clientY });
                }}
              >
                <span className="fly-node">
                  <ToolIcon name={node.glyph} />
                  <span>{node.label}</span>
                  <small>{node.state}</small>
                </span>
              </li>
            ))}
          </ul>
        </li>
      </ul>
      {menu && (
        <div
          role="menu"
          aria-label={menu.node.label}
          className="ovg-menu fly-context"
          style={{ left: menu.x, top: menu.y }}
          onKeyDown={(e) => {
            const list = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]'));
            const at = list.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'Escape' || e.key === 'Tab') {
              e.preventDefault();
              close();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              list[(at + (e.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length]?.focus();
            }
          }}
        >
          {menu.node.menu.map((a) => (
            <MenuItem key={a.id} action={a} close={close} />
          ))}
        </div>
      )}
    </div>
  );
}

// SPEC 116 FR-1169: Vite bundles photos.worker.ts from this literal (see inspectPhotos).
export const photoWorker = () => new Worker(new URL('./photos.worker.ts', import.meta.url), { type: 'module' });

function Thumb({ photo }: { photo: Photo }) {
  const [src, setSrc] = useState('');
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (photo.unreadable) return;
    if (photo.link && !photo.thumb) {
      setSrc(photo.link.url);
      return;
    }
    let url = '',
      live = true;
    const show = (blob: Blob) => live && setSrc((url = URL.createObjectURL(blob)));
    // A photo saved without a thumbnail gets one from a worker once its tile comes near the view.
    const near = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        near.disconnect();
        void thumbOf(photo, photoWorker).then(show);
      },
      { root: box.current?.closest('.ov-fly-list'), rootMargin: '100%' },
    );
    if (photo.thumb) show(photo.thumb);
    else {
      // Tiles are keyed by index: drop the image of the photo this tile showed before.
      setSrc('');
      near.observe(box.current!);
    }
    return () => {
      live = false;
      near.disconnect();
      URL.revokeObjectURL(url);
    };
  }, [photo]);
  return (
    <i className="fly-thumb" ref={box}>
      {photo.unreadable ? 'Ảnh lỗi' : src && <img src={src} alt="" loading="lazy" decoding="async" />}
    </i>
  );
}

const filters = ['Tất cả', 'GPS', 'Thiếu GPS', 'Bản trùng', 'Lỗi'];
// Photos pane: thumbnails or a list, filterable, with alignment marks after processing.
export function PhotoPane({
  photos,
  visible,
  selected,
  select,
  filter,
  setFilter,
  aligned,
  summary,
}: {
  photos: Photo[];
  visible: number[];
  selected: number;
  select: (i: number) => void;
  filter: string;
  setFilter: (f: string) => void;
  aligned?: (i: number) => boolean;
  summary: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState(true);
  const pos = visible.indexOf(selected);
  useEffect(() => {
    list.current?.children[pos]?.scrollIntoView({ block: 'nearest' });
  }, [pos]);
  const total = (k: string) => (k === 'Tất cả' ? photos.length : photos.filter((p) => photoStatus(p) === k).length);
  return (
    <div className="fly-photos">
      <div className="fly-viewbar">
        <div className="fly-summary">{summary}</div>
        <select
          aria-label="Lọc ảnh"
          value={filter}
          onChange={(e) => {
            const v = e.target.value;
            setFilter(v);
            select(v === 'Tất cả' ? 0 : photos.findIndex((p) => photoStatus(p) === v));
          }}
        >
          {filters.map((k) => (
            <option key={k} disabled={!total(k)} value={k}>
              {k} ({total(k)})
            </option>
          ))}
        </select>
        <button type="button" aria-pressed={grid} onClick={() => setGrid(true)}>
          Lưới
        </button>
        <button type="button" aria-pressed={!grid} onClick={() => setGrid(false)}>
          Danh sách
        </button>
      </div>
      {photos.length ? (
        <div
          className="ov-fly-list"
          data-view={grid ? 'grid' : 'list'}
          ref={list}
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            const n = pos + step;
            if (n < 0 || n >= visible.length) return;
            select(visible[n]);
            (list.current?.children[n] as HTMLElement | undefined)?.focus();
          }}
        >
          {visible.map((i) => {
            const status = photoStatus(photos[i]);
            const done = aligned?.(i);
            return (
              <button
                type="button"
                key={i}
                tabIndex={i === selected ? 0 : -1}
                aria-pressed={i === selected}
                title={photoName(photos[i]) + ' · ' + status}
                data-status={status}
                onClick={() => select(i)}
              >
                {grid && <Thumb photo={photos[i]} />}
                <span>
                  {i + 1}. {photoName(photos[i])}
                </span>
                <small>
                  {status}
                  {done != null && <b data-aligned={done}>{done ? ' · Đã căn' : ' · Chưa căn'}</b>}
                </small>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="fly-empty">Chưa có ảnh. Kéo thả ảnh JPEG vào đây hoặc dùng Tệp → Thêm ảnh.</p>
      )}
    </div>
  );
}
