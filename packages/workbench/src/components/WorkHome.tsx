import { StoreSectionContext } from './Store';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { Button, Dropdown, Empty, Input, Menu, Select, Tag, Tooltip } from '@arco-design/web-react';
import {
  IconApps, IconArrowLeft, IconCalendar, IconDown, IconFile, IconFilter, IconFullscreen, IconLayout,
  IconLocation, IconPlus, IconRefresh, IconRight, IconSearch, IconStorage, IconSafe,
} from '@arco-design/web-react/icon';
import type { DockviewApi, IDockviewHeaderActionsProps } from 'dockview-react';
import { useWorkbench } from '../WorkbenchContext';
import type { NotificationRecord, RegisteredDocType } from '../types';
import { normalizeSearchText, panelIdForDocType } from '../registries';
import { principalHasRole } from '../roles';
import { OverviewPanel } from './OverviewPanel';
import { WorkDetails } from './WorkDetails';

import { request, workParticipant, workStatus, type WorkItem } from '../workItems';
const pages = { home: 'Trang chủ', work: 'Việc của tôi' };
export type HomePage = keyof typeof pages;
const layouts = { ...pages, multi: 'Đa nhiệm' };
const isWork = (layout: Layout) => layout === 'work' || layout === 'multi';
type Layout = keyof typeof layouts;
type Recent = { id: string; title: string; time: Date };
const tabs = ['Cần xử lý', 'Đã gửi', 'Đã hoàn thành'];

function split(dock: DockviewApi) {
  return window.innerWidth > 768 && dock.width >= 645;
}

function useHome(enabled: boolean, dock: DockviewApi | null, active: boolean, reset: number, storefront: boolean, changePage?: (store: boolean) => void) {
  const { authToken, lastRealtimeEvent, metadata, commands, activePanelId, openDocument, workspaceApp, workspace, principal, displayName } = useWorkbench();
  // The outer Framework controls stay mounted even when an app owns the dock.
  const framework = enabled || (!!workspaceApp && !!changePage);
  const [layout, setLayout] = useState<Layout>('work');
  const section = useContext(StoreSectionContext);
  const workPage = section?.path === '/work';
  const [storeQuery, setStoreQuery] = useState('');
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 768);
  const [tab, setTab] = useState(0);
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const [notifications, setNotifications] = useState<NotificationRecord[]>();
  const [notificationRevision, refreshNotifications] = React.useReducer(value => value + 1, 0);
  const [notificationError, setNotificationError] = useState(false);
  const unread = notifications?.filter(row => !row.is_read).length ?? 0;
  const [recent, setRecent] = useState<Recent[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [result, setResult] = useState<{ sent: boolean; items: WorkItem[]; error?: boolean }>();
  const appInbox = framework && !!workspaceApp && !workspace && !!dock?.getPanel('overview')?.api.isVisible;
  const sent = enabled && (workPage || isWork(layout)) && tab === 1;
  // A burst of document changes should only trigger one inbox refresh.
  useEffect(() => {
    if (!framework || !active || !lastRealtimeEvent) return;
    const timer = window.setTimeout(() => setRevision(v => v + 1), 450);
    return () => window.clearTimeout(timer);
  }, [framework, active, lastRealtimeEvent]);
  useEffect(() => {
    if (!framework || !active || !authToken) return;
    const controller = new AbortController();
    request<NotificationRecord[]>('/api/notifications?limit=50', authToken, controller.signal)
      .then(rows => {
        if (!Array.isArray(rows)) throw new Error();
        if (!controller.signal.aborted) { setNotifications(rows); setNotificationError(false); }
      })
      .catch(() => { if (!controller.signal.aborted) { setNotifications([]); setNotificationError(true); } });
    return () => controller.abort();
  }, [active, framework, authToken, revision, notificationRevision, activePanelId === 'notifications-jobs']);

  useEffect(() => {
    if ((!enabled && !appInbox) || !active || (storefront && !workPage) || !authToken) return;
    const controller = new AbortController();
    request<WorkItem[]>('/api/work-queue?sent=' + sent, authToken, controller.signal)
      .then(items => {
        if (!Array.isArray(items)) throw new Error();
        if (!controller.signal.aborted) setResult({ sent, items });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ sent, items: [], error: true });
      });
    return () => controller.abort();
  }, [enabled, appInbox, workspaceApp, active, storefront, workPage, layout, sent, revision, authToken, activePanelId === 'overview']);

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
    const wide = split(dock);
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
    const overview = dock.getPanel('overview') || dock.addPanel({ id: 'overview', title: layouts.work, component: 'overview' });
    overview.api.setTitle(layouts[next]);
    const assistant = dock.getPanel('assistant');
    const keepAssistant = assistant?.api.isActive && !activate;
    const existing = dock.getPanel('work-detail');
    if (activate && existing && existing.group === overview.group && split(dock)) existing.api.close();
    if (!isWork(next) || !split(dock)) dock.getPanel('work-detail')?.api.close();
    else detail();
    // On a phone AI shares the main tab strip. Move it, keeping its draft mounted.
    const side = dock.getPanel('work-detail');
    const group = !split(dock) ? overview.group : side?.group;
    if (assistant && group && assistant.group !== group && (!split(dock) || assistant.group === overview.group)) {
      assistant.api.moveTo({ group, position: 'center', skipSetActive: !keepAssistant });
    }
    if (keepAssistant && !assistant.api.isVisible) assistant.api.setActive();
    if (next !== 'multi' || !split(dock)) dock.getPanel('work-recent')?.api.close();
    else if (!dock.getPanel('work-recent')) dock.addPanel({
      id: 'work-recent', component: 'work-recent', title: 'Mở gần đây', initialHeight: 200,
      position: { referencePanel: overview, direction: 'below' }, inactive: true,
    });
    if (activate) {
      if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
      overview.api.setActive();
    }
  }

  useEffect(() => {
    if (!dock || !active) return;
    const printing = () => window.matchMedia('print').matches ||
      !!document.querySelector('dialog.wb-print-dialog[open]');
    if (!enabled) {
      dock.getPanel("work-detail")?.api.close();
      dock.getPanel("work-recent")?.api.close();
      // A side-by-side assistant is too narrow on phones. Share the document tab strip.
      const media = window.matchMedia('screen and (max-width: 768px)');
      let moved = false;
      const arrangeAssistant = () => {
        // Paper dimensions are not a resize of the user's editing surface.
        if (printing()) return;
        const assistant = dock.getPanel('assistant');
        const main = dock.panels.find(p => p.id !== 'assistant');
        if (!assistant || !main) return;
        if (!media.matches) {
          if (moved && assistant.group === main.group) {
            assistant.api.moveTo({ group: main.group, position: 'right', skipSetActive: !assistant.api.isActive });
            assistant.api.setSize({ width: Math.min(420, Math.round(dock.width * .4)) });
          }
          moved = false;
          return;
        }
        if (assistant.group === main.group) return;
        moved = true;
        assistant.api.moveTo({ group: main.group, position: 'center', skipSetActive: !assistant.api.isActive });
      };
      arrangeAssistant();
      media.addEventListener('change', arrangeAssistant);
      return () => media.removeEventListener('change', arrangeAssistant);
    }
    if (storefront) return;
    const sync = () => {
      if (!dock.width || printing()) return;
      const wide = split(dock);
      if (wide === previous) return;
      if (wide && previous === false) dock.getPanel('work-detail')?.api.close();
      previous = wide;
      setNarrow(!wide);
      const work = dock.getPanel('overview');
      work?.api.setTitle(layouts[layout]);
      if (!work || work.api.isVisible) arrange(layout, false);
    };
    let previous: boolean | undefined;
    sync();
    const workspace = document.getElementById('workbench-main');
    const observer = new ResizeObserver(sync);
    if (workspace) observer.observe(workspace);
    return () => observer.disconnect();
  }, [dock, enabled, active, layout, reset, storefront]);

  function choose(next: Layout) {
    if (next === 'home' || storefront || !enabled) changePage?.(next === 'home');
    if (next === 'home') { if (!section || section.path === '/apps') setStoreQuery(''); return; }
    setLayout(next);
    if (enabled) arrange(next, true);
  }
  const pendingCreate = React.useRef<RegisteredDocType | undefined>(undefined);
  useEffect(() => {
    if (!active || !enabled) pendingCreate.current = undefined;
    if (!pendingCreate.current || storefront || !dock) return;
    const doc = pendingCreate.current;
    pendingCreate.current = undefined;
    create(doc);
  }, [active, enabled, storefront, dock]);
  function create(doc: RegisteredDocType) {
    if (workPage) {
      pendingCreate.current = doc;
      changePage?.(false);
      return;
    }
    if (!dock) return;
    const id = 'new:' + doc.app + ':' + doc.name;
    const existing = dock.getPanel(id);
    if (existing) return existing.api.setActive();
    dock.addPanel({ id, title: 'Tạo ' + doc.label, component: 'doctype',
      params: { app: doc.app, name: doc.name, newRecord: true },
      position: dock.getPanel('overview') ? { referencePanel: 'overview', direction: 'within' } : undefined });
  }
  function reopen(id: string) {
    const [kind, app, name, record] = id.split(':');
    if (kind === 'record') openDocument?.(app, name, record);
    else commands.execute(panelIdForDocType(app, name));
  }
  const today = dayKey(new Date());
  const rank = (item: WorkItem) => rowDay(item) === today ? 0 : rowDay(item) > today ? 1 : 2;
  const items = result?.sent === sent ? result.items : [];
  const appName = (item: WorkItem) => metadata.getApps().find(app => app.id === item.app)?.label || item.app;
  const rows = items.filter(item => (sent || item.status === (tab === 0 ? 'draft' : 'submitted'))
    && (!filter || filter === item.app)
    && normalizeSearchText([item.body, metadata.getDocType(item.app, item.doctype)?.label, item.doc_no,
      workParticipant(item.created_by, item.sender_name, principal?.user_id, displayName),
      sent ? workParticipant(item.assignee_user_id, item.assignee_name, principal?.user_id, displayName) : '',
      appName(item)].join(' ')).includes(normalizeSearchText(query))).sort((a, b) => rank(a) - rank(b));
  function backToList() {
    dock?.getPanel('overview')?.api.setActive();
    if (dock && !split(dock)) dock.getPanel('work-detail')?.api.close();
  }
  function toggleDetail() {
    if (!dock) return;
    const existing = dock.getPanel('work-detail');
    if (existing?.api.isVisible) existing.api.close();
    else detail();
  }
  return { notifications, notificationError, refreshNotifications, framework, enabled, active, layout, storefront, storeQuery, setStoreQuery, choose, backToList, toggleDetail, narrow, tab, setTab, query, setQuery, filter, setFilter, unread, recent, reopen,
    refresh: () => setRevision(v => v + 1), revision, create, rows, appName, appItems: items.filter(item => item.app === workspaceApp),
    loading: result?.sent !== sent, error: result?.error, current: rows.find(row => row.id === selected) || rows[0],
    select: (id: string) => { setSelected(id); if (workPage) return; if (dock?.hasMaximizedGroup()) dock.exitMaximizedGroup(); detail(); } };
}

const HomeContext = createContext<ReturnType<typeof useHome> | null>(null);
export const useWorkHome = () => useContext(HomeContext)!;
export function SurfaceVisibility({ visible, children }: React.PropsWithChildren<{ visible: boolean }>) {
  const home = useWorkHome();
  return <HomeContext.Provider value={{ ...home, active: home.active && visible }}>{children}</HomeContext.Provider>;
}
export function HomeProvider({ children, chooseLayout, enabled, dock, active, reset, storefront = false, changePage }: React.PropsWithChildren<{
  storefront?: boolean; changePage?: (store: boolean) => void;
  chooseLayout: React.Ref<((layout: HomePage) => void)>;
  enabled: boolean; dock: DockviewApi | null; active: boolean; reset: number;
}>) {
  const value = useHome(enabled, dock, active, reset, storefront, changePage);
  React.useImperativeHandle(chooseLayout, () => value.choose, [value.choose]);
  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}

export function LayoutPicker() {
  const { commands } = useWorkbench();
  const { layout, choose, storefront } = useWorkHome();
  return <Dropdown trigger="click" position="tr" droplist={
    <Menu selectedKeys={[storefront ? 'home' : layout]} onClickMenuItem={key => key === 'reset' ? commands.execute('workbench:reset-layout') : key === 'work' ? commands.execute('nav:work') : choose(key as Layout)}>
      {Object.entries(layouts).map(([key, name]) => <Menu.Item key={key}>{name}</Menu.Item>)}
      <Menu.Item key="reset"><IconRefresh /> Đặt lại bố cục</Menu.Item>
    </Menu>}>
    <button className="wh-layout" type="button"><IconLayout /> Bố cục <IconDown /></button>
  </Dropdown>;
}

export function GroupTools({ api, group }: IDockviewHeaderActionsProps) {
  const { refresh, layout, toggleDetail, narrow } = useWorkHome();
  return <div className="wh-tools">
    {group.activePanel?.id === 'overview' && isWork(layout) && !narrow &&
      <Button type="text" aria-label="Ẩn hoặc hiện chi tiết" onClick={toggleDetail} icon={<IconLayout />} />}
    {group.activePanel?.id === 'overview' && isWork(layout) && <Button type="text" aria-label="Làm mới" onClick={refresh} icon={<IconRefresh />} />}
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

export function CreateMenu({ documents }: { documents?: RegisteredDocType[] }) {
  const { metadata, permissions, principal } = useWorkbench();
  const { create } = useWorkHome();
  const docs = (documents ?? metadata.getDocTypes()).filter(doc => {
    if (doc.is_child) return false;
    if (principalHasRole(principal, 'admin')) return true;
    const rules = permissions.filter(rule => rule.app === doc.app && rule.doctype === doc.name);
    return rules.length ? rules.some(rule => rule.allow_create && principalHasRole(principal, rule.role)) : principalHasRole(principal, 'editor');
  });
  if (!docs.length) return null;
  return <Dropdown trigger="click" position={documents ? 'bl' : 'br'} droplist={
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

function WorkList({ onSelect }: { onSelect?: () => void }) {
  const home = useWorkHome();
  const { metadata } = useWorkbench();
  const [search, setSearch] = useState(Boolean(home.query));
  React.useEffect(()=>{if(home.query)setSearch(true);},[home.query]);
  const [filter, setFilter] = useState(Boolean(home.filter));
  const today = dayKey(new Date());
  const groups = new Map<string, WorkItem[]>();
  for (const item of home.rows) {
    const day = rowDay(item);
    const label = day === today ? 'Hôm nay' : day > today ? 'Sắp tới' : 'Trước đây';
    groups.set(label, [...(groups.get(label) || []), item]);
  }
  return <div className="wh-container"><section className="wh-work">
    <header><h1>Việc của tôi</h1>
      {onSelect && <Button type="text" aria-label="Làm mới công việc" icon={<IconRefresh />} onClick={home.refresh} />}
      <CreateMenu />
    </header>
    <div className="wh-tabs">
      {tabs.map((label, i) => <Tooltip key={label} content={['Việc nhận trên phiếu nháp', 'Việc bạn đã giao', 'Việc nhận trên phiếu đã duyệt'][i]}>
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
          return <button type="button" className="wh-row" key={row.id} aria-pressed={selected} onClick={() => { home.select(row.id); onSelect?.(); }}>
            <Icon className="wh-symbol" />
            <span><strong>{row.body || metadata.getDocType(row.app, row.doctype)?.label || row.doctype}</strong><small>{home.appName(row)}{row.doc_no && '   ·   ' + row.doc_no}</small></span>
            {selected && <Tag color={row.status === 'submitted' ? 'green' : 'orange'}>{workStatus(row)}</Tag>}
            <time title={row.due_date ? 'Hạn xử lý' : 'Ngày gửi'}>{rowDay(row).split('-').reverse().join('/')}</time><IconRight />
          </button>;
        })}
      </React.Fragment>;
    })}
    {home.recent.length > 0 && home.layout !== 'multi' && <><h2>Mở gần đây</h2><RecentWork /></>}
  </section></div>;
}

export function WorkPage() {
  const host = React.useRef<HTMLElement>(null);
  const [compact, setCompact] = useState(() => window.innerWidth <= 768);
  const [reading, setReading] = useState(false);
  const home = useWorkHome();
  React.useLayoutEffect(() => {
    const node = host.current!;
    const resize = () => setCompact(node.clientWidth < 740);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const showDetail = compact && reading && !!home.current;
  return <section ref={host} aria-label="Việc của tôi" className="ovf-work-page" data-compact={compact}>
    <div hidden={showDetail}><WorkList onSelect={() => setReading(compact)} /></div>
    {(!compact || showDetail) && <WorkInspector page onBack={compact ? () => setReading(false) : undefined} />}
  </section>;
}

export function HomePanel() {
  const { enabled } = useWorkHome();
  return enabled ? <WorkList /> : <OverviewPanel />;
}

export function DetailPanel() { return <WorkInspector />; }

function WorkInspector({ page, onBack }: { page?: boolean; onBack?: () => void } = {}) {
  const { current, enabled, active, revision, narrow, backToList, loading } = useWorkHome();
  if (!enabled || !active) return null;
  return <div className="wh-inspector">
    {(page ? onBack : narrow) && <Button type="text" icon={<IconArrowLeft />} onClick={onBack ?? backToList}>Về danh sách</Button>}
    {current ? <WorkDetails key={current.id + ':' + revision} item={current} /> :
      <Empty description={loading ? 'Đang tải…' : 'Chọn một việc để xem chi tiết'} />}
  </div>;
}
