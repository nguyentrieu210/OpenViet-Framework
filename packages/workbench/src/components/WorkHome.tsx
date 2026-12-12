import React, { createContext, useContext, useEffect, useState } from 'react';
import { Button, Dropdown, Empty, Input, Menu, Select, Tag, Tooltip } from '@arco-design/web-react';
import {
  IconApps, IconCalendar, IconDown, IconFile, IconFilter, IconFullscreen, IconLayout,
  IconLocation, IconPlus, IconRefresh, IconRight, IconSearch, IconStorage, IconSafe,
} from '@arco-design/web-react/icon';
import type { DockviewApi, IDockviewHeaderActionsProps } from 'dockview-react';
import { useWorkbench } from '../WorkbenchContext';
import type { NotificationRecord, RegisteredDocType } from '../types';
import { normalizeSearchText, panelIdForDocType } from '../registries';
import { principalHasRole } from '../roles';
import { OverviewPanel } from './OverviewPanel';
import { WorkDetails } from './WorkDetails';

import { request, workStatus, type WorkItem } from '../workItems';
const layouts = { work: 'Việc của tôi', apps: 'Ứng dụng', multi: 'Đa nhiệm' };
type Layout = keyof typeof layouts;
type Recent = { id: string; title: string; time: Date };
const tabs = ['Cần xử lý', 'Đã gửi', 'Đã hoàn thành'];

function useHome(enabled: boolean, dock: DockviewApi | null, user: string, active: boolean, reset: number) {
  const { authToken, lastRealtimeEvent, metadata, commands, activePanelId, openDocument } = useWorkbench();
  const key = 'ovf:workbench:home:v1:' + user;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const value = localStorage.getItem(key);
      if (value === 'apps' || value === 'multi') return value;
    } catch { /* Storage is optional. */ }
    return 'work';
  });
  const [tab, setTab] = useState(0);
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const [unread, setUnread] = useState(0);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [result, setResult] = useState<{ sent: boolean; items: WorkItem[]; error?: boolean }>();
  const sent = tab === 1;
  useEffect(() => {
    if (!enabled || !active || !authToken) return;
    const controller = new AbortController();
    request<NotificationRecord[]>('/api/notifications?limit=50', authToken, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setUnread(rows.filter(row => !row.is_read).length); })
      .catch(() => { if (!controller.signal.aborted) setUnread(0); });
    return () => controller.abort();
  }, [active, enabled, authToken, revision, lastRealtimeEvent, activePanelId === 'notifications-jobs']);

  useEffect(() => {
    if (!enabled || !active || layout === 'apps' || !authToken) return;
    const controller = new AbortController();
    request<WorkItem[]>('/api/work-queue?sent=' + sent, authToken, controller.signal)
      .then(items => {
        if (!Array.isArray(items)) throw new Error();
        if (!controller.signal.aborted) setResult({ sent, items });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ sent, items: [], error: true });
      });
    return () => controller.abort();
  }, [enabled, active, layout, sent, revision, authToken, lastRealtimeEvent, activePanelId === 'overview']);

  useEffect(() => {
    if (!dock || !enabled) return;
    const sub = dock.onDidActivePanelChange(() => {
      const panel = dock.activePanel;
      if (!panel || !/^(record|doctype):/.test(panel.id)) return;
      const entry = { id: panel.id, title: panel.title || panel.id, time: new Date() };
      setRecent(prev => [entry, ...prev.filter(row => row.id !== entry.id)].slice(0, 6));
    });
    return () => sub.dispose();
  }, [dock, enabled]);

  function detail() {
    if (!dock) return;
    const wide = dock.width >= 735;
    const panel = dock.getPanel('work-detail') || dock.addPanel({
      id: 'work-detail', title: 'Chi tiết', component: 'work-detail',
      position: { referencePanel: 'overview', direction: wide ? 'right' : 'within' },
      initialWidth: wide ? Math.round(dock.width * .41) : undefined,
      inactive: wide,
    });
    if (!panel.api.isVisible || !wide) panel.api.setActive();
  }

  function arrange(next: Layout, activate: boolean) {
    if (!dock) return;
    const overview = dock.getPanel('overview') || dock.addPanel({ id: 'overview', title: 'Tổng quan', component: 'overview' });
    if (next === 'apps' || dock.width < 735) dock.getPanel('work-detail')?.api.close();
    else detail();
    if (next !== 'multi' || dock.width < 735) dock.getPanel('work-recent')?.api.close();
    else if (!dock.getPanel('work-recent')) dock.addPanel({
      id: 'work-recent', component: 'work-recent', title: 'Mở gần đây', initialHeight: 200,
      position: { referencePanel: overview, direction: 'below' }, inactive: true,
    });
    if (activate) overview.api.setActive();
  }

  useEffect(() => {
    if (!dock) return;
    if (!enabled) {
      dock.getPanel("work-detail")?.api.close();
      dock.getPanel("work-recent")?.api.close();
      return;
    }
    const sync = () => {
      if (!dock.width) return;
      const wide = dock.width >= 735;
      if (wide === previous) return;
      previous = wide;
      arrange(layout, false);
    };
    let previous: boolean | undefined;
    sync();
    const sub = dock.onDidLayoutChange(sync);
    return () => sub.dispose();
  }, [dock, enabled, layout, reset]);

  function choose(next: Layout) {
    setLayout(next);
    try { localStorage.setItem(key, next); } catch { /* Restricted storage. */ }
    arrange(next, true);
  }
  function create(doc: RegisteredDocType) {
    if (!dock) return;
    const id = 'new:' + doc.app + ':' + doc.name;
    const existing = dock.getPanel(id);
    if (existing) return existing.api.setActive();
    dock.addPanel({ id, title: 'Tạo ' + doc.label, component: 'doctype',
      params: { app: doc.app, name: doc.name, newRecord: true },
      position: { referencePanel: 'overview', direction: 'within' } });
  }
  function reopen(id: string) {
    const [kind, app, name, record] = id.split(':');
    if (kind === 'record') openDocument?.(app, name, record);
    else commands.execute(panelIdForDocType(app, name));
  }
  const items = result?.sent === sent ? result.items : [];
  const appName = (item: WorkItem) => metadata.getApps().find(app => app.id === item.app)?.label || item.app;
  const rows = items.filter(item => (sent || item.status === (tab === 0 ? 'draft' : 'submitted'))
    && (!filter || filter === item.app)
    && normalizeSearchText([item.body, item.doc_no, item.created_by, appName(item)].join(' ')).includes(normalizeSearchText(query)));
  return { enabled, layout, choose, tab, setTab, query, setQuery, filter, setFilter, unread, recent, reopen,
    refresh: () => setRevision(v => v + 1), revision, create, rows, appName,
    loading: result?.sent !== sent, error: result?.error, current: rows.find(row => row.id === selected) || rows[0],
    select: (id: string) => { setSelected(id); detail(); } };
}

const HomeContext = createContext<ReturnType<typeof useHome> | null>(null);
export const useWorkHome = () => useContext(HomeContext)!;
export function HomeProvider({ children, enabled, dock, user, active, reset }: React.PropsWithChildren<{
  enabled: boolean; dock: DockviewApi | null; user: string; active: boolean; reset: number;
}>) {
  const value = useHome(enabled, dock, user, active, reset);
  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}

export function LayoutPicker() {
  const { layout, choose } = useWorkHome();
  return <Dropdown trigger="click" position="tr" droplist={
    <Menu selectedKeys={[layout]} onClickMenuItem={key => choose(key as Layout)}>
      {Object.entries(layouts).map(([key, name]) => <Menu.Item key={key}>{name}</Menu.Item>)}
    </Menu>}>
    <button className="wh-layout" type="button"><IconLayout /> Bố cục <IconDown /></button>
  </Dropdown>;
}

export function GroupTools({ api, group }: IDockviewHeaderActionsProps) {
  const { refresh } = useWorkHome();
  return <div className="wh-tools">
    {group.activePanel?.id === 'overview' && <Button type="text" aria-label="Làm mới" onClick={refresh} icon={<IconRefresh />} />}
    <Button type="text" aria-label="Phóng to hoặc khôi phục" icon={<IconFullscreen />}
      onClick={() => api.isMaximized() ? api.exitMaximized() : api.maximize()} />
  </div>;
}

export function RecentWork() {
  const { recent, reopen } = useWorkHome();
  return <section className="wh-recents">
    {!recent.length && <p>Chưa mở phiếu nào trong phiên này.</p>}
    {recent.map(row => <button type="button" key={row.id} onClick={() => reopen(row.id)}>
      <IconFile /> <span>{row.title}</span><time>{row.time.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</time>
    </button>)}
  </section>;
}

function CreateMenu() {
  const { metadata, permissions, principal } = useWorkbench();
  const { create } = useWorkHome();
  const docs = metadata.getDocTypes().filter(doc => {
    if (doc.is_child) return false;
    if (principalHasRole(principal, 'admin')) return true;
    const rules = permissions.filter(rule => rule.app === doc.app && rule.doctype === doc.name);
    return rules.length ? rules.some(rule => rule.allow_create && principalHasRole(principal, rule.role)) : principalHasRole(principal, 'editor');
  });
  if (!docs.length) return null;
  return <Dropdown trigger="click" position="br" droplist={
    <Menu style={{ maxHeight: '50vh', overflowY: 'auto' }} onClickMenuItem={index => create(docs[Number(index)])}>
      {docs.map((doc, index) => <Menu.Item key={String(index)}>{doc.label}</Menu.Item>)}
    </Menu>}>
    <Button type="primary" icon={<IconPlus />}>Tạo mới <IconDown /></Button>
  </Dropdown>;
}

function dayKey(d: Date) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
const rowDay = (item: WorkItem) => item.due_date && /^\d{4}-\d\d-\d\d$/.test(item.due_date)
  ? item.due_date : dayKey(new Date(item.created_at));

function WorkList() {
  const home = useWorkHome();
  const { metadata } = useWorkbench();
  const [search, setSearch] = useState(Boolean(home.query));
  const [filter, setFilter] = useState(Boolean(home.filter));
  const today = dayKey(new Date());
  const groups = new Map<string, WorkItem[]>();
  for (const item of home.rows) {
    const day = rowDay(item);
    const label = day === today ? 'Hôm nay' : day > today ? 'Sắp tới' : 'Trước đây';
    groups.set(label, [...(groups.get(label) || []), item]);
  }
  return <div className="wh-container"><section className="wh-work">
    <header><h1>Việc của tôi</h1><CreateMenu /></header>
    <div className="wh-tabs">
      {tabs.map((label, i) => <Tooltip key={label} content={['Việc nhận trên phiếu nháp', 'Việc bạn đã giao', 'Việc nhận trên phiếu đã ghi sổ'][i]}>
        <button type="button" aria-pressed={home.tab === i} onClick={() => home.setTab(i)}>
          {label}{i === 0 && home.tab === 0 && <b>{home.rows.length}</b>}
        </button>
      </Tooltip>)}
      <div className="wh-tools">
        <Button type="text" aria-label="Tìm việc" icon={<IconSearch />} onClick={() => { setSearch(!search); home.setQuery(''); }} />
        <Button type="text" aria-label="Lọc theo ứng dụng" icon={<IconFilter />} onClick={() => { setFilter(!filter); home.setFilter(''); }} />
      </div>
    </div>
    {search && <Input autoFocus allowClear aria-label="Từ khóa" placeholder="Tìm việc, mã phiếu, người gửi…" value={home.query} onChange={home.setQuery} />}
    {filter && <Select aria-label="Ứng dụng" value={home.filter} onChange={home.setFilter}>
      <Select.Option value="">Tất cả ứng dụng</Select.Option>
      {metadata.getApps().map(app => <Select.Option key={app.id} value={app.id}>{app.label}</Select.Option>)}
    </Select>}
    {home.loading ? <p role="status">Đang tải công việc…</p> : home.error ?
      <p role="alert">Không tải được công việc. <Button onClick={home.refresh}>Thử lại</Button></p> :
      !home.rows.length && <Empty description={home.query || home.filter ? 'Không có kết quả phù hợp' : 'Chưa có việc trong mục này'} />}
    {['Hôm nay', 'Sắp tới', 'Trước đây'].map(label => {
      const items = groups.get(label);
      return items && <React.Fragment key={label}><h2>{label}</h2>
        {items.map(row => {
          const selected = row.id === home.current?.id;
          const name = row.doctype.toLowerCase();
          const Icon = name.includes('expense') ? IconSafe : name.includes('leave') ? IconCalendar :
            name.includes('parcel') ? IconLocation : name.includes('ledger') ? IconStorage : IconApps;
          return <button type="button" className="wh-row" key={row.id} aria-pressed={selected} onClick={() => home.select(row.id)}>
            <Icon className="wh-symbol" />
            <span><strong>{row.body}</strong><small>{home.appName(row)}{row.doc_no && '   ·   ' + row.doc_no}</small></span>
            {selected && <Tag color={row.status === 'submitted' ? 'green' : 'orange'}>{workStatus(row)}</Tag>}
            <time title={row.due_date ? 'Hạn xử lý' : 'Ngày gửi'}>{rowDay(row).split('-').reverse().join('/')}</time><IconRight />
          </button>;
        })}
      </React.Fragment>;
    })}
    {home.recent.length > 0 && home.layout !== 'multi' && <><h2>Mở gần đây</h2><RecentWork /></>}
  </section></div>;
}

export function HomePanel() {
  const { enabled, layout } = useWorkHome();
  return enabled && layout !== 'apps' ? <WorkList /> : <OverviewPanel />;
}

export function DetailPanel() {
  const { current, enabled, revision } = useWorkHome();
  return enabled && current ? <WorkDetails key={current.id + ':' + revision} item={current} /> :
    <Empty description="Chọn một việc để xem chi tiết" />;
}
