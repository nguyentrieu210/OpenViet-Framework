import React from 'react';
import { IconApps, IconArrowRight, IconList, IconSearch } from '@arco-design/web-react/icon';
import '../brand/directory.css';

type ToolsProps = {
  query: string;
  onQuery: (query: string) => void;
  list: boolean;
  onList: (list: boolean) => void;
  hideSearch?: boolean;
  onEnter?: () => void;
};

export function DirectoryTools({ query, onQuery, list, onList, onEnter, hideSearch }: ToolsProps) {
  return <div className="ov-tools">
    {!hideSearch && <label>
      <IconSearch aria-hidden="true" />
      <input type="search" aria-label="Tìm ứng dụng" placeholder="Tìm ứng dụng…" value={query}
        onChange={event => onQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); onQuery(''); }
          if (event.key === 'Enter') onEnter?.();
        }} />
    </label>}
    <div role="group" aria-label="Cách hiển thị ứng dụng">
      <button type="button" title="Dạng lưới" aria-label="Dạng lưới" aria-pressed={!list} onClick={() => onList(false)}><IconApps /></button>
      <button type="button" title="Dạng danh sách" aria-label="Dạng danh sách" aria-pressed={list} onClick={() => onList(true)}><IconList /></button>
    </div>
  </div>;
}

type TileProps = {
  children?: React.ReactNode;
  id: string;
  title: string;
  label?: string;
  icon: React.ReactNode;
  summary: string;
  detail?: string;
  href: string;
  onOpen: () => void;
  actionOnly?:boolean;
};

export function AppTile({ actionOnly, children, id, title, label, icon, summary, detail, href, onOpen }: TileProps) {
  return <a className={actionOnly ? 'eco-action' : children ? 'eco-preview' : 'ov-tile'} href={href} aria-label={label ?? title} data-app={id}
    onClick={event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onOpen();
    }}>
    {actionOnly ? <>Mở <IconArrowRight aria-hidden="true"/></> : children ?? <>
      <span aria-hidden="true">{icon}</span>
      <strong>{title}</strong>
      <p>{summary}</p>
      {detail && <small>{detail}</small>}
      <IconArrowRight aria-hidden="true" />
    </>}
  </a>;
}
