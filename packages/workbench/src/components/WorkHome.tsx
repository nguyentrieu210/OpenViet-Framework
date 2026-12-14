import { useNotifications } from './NotificationFeed';
import {useDocumentCreation} from './DocTypePanel';
import {canCreate} from './doctype/presentation';
import { StoreSectionContext } from './Store';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { Button, Dropdown, Empty, Input, Menu, Select, Tag, Tooltip } from '@arco-design/web-react';
import {
  IconApps, IconArrowLeft, IconCalendar, IconDown, IconFile, IconFilter, IconLayout,
  IconLocation, IconPlus, IconRefresh, IconRight, IconSearch, IconStorage, IconSafe,
} from '@arco-design/web-react/icon';
import type { DockviewApi } from 'dockview-react';
import { useWorkbench } from '../WorkbenchContext';
import type { RegisteredDocType } from '../types';
import { normalizeSearchText, panelIdForDocType } from '../registries';
import { OverviewPanel } from './OverviewPanel';
import { WorkDetails } from './WorkDetails';

import { request, workParticipant, workStatus, type WorkItem } from '../workItems';
export type HomePage = 'home' | 'work';
type Recent = { id: string; title: string; time: Date };
const tabs = ['Cần xử lý', 'Đã gửi', 'Đã hoàn thành'];

function useHome(enabled: boolean, dock: DockviewApi | null, active: boolean, storefront: boolean, changePage?: (store: boolean) => void) {
  const { authToken, lastRealtimeEvent, metadata, commands, activePanelId, openDocument, workspaceApp, workspace, principal, displayName } = useWorkbench();
  // The outer Framework controls stay mounted even when an app owns the dock.
  const framework = enabled || (!!workspaceApp && !!changePage);
  const section = useContext(StoreSectionContext);
  const portalInbox = React.useRef<HTMLElement>(null);
  const workPage = section?.path === '/work';
  const [storeQuery, setStoreQuery] = useState('');
  const [tab, setTab] = useState(0);
  const [selected, setSelected] = useState('');
  const [revision, setRevision] = useState(0);
  const feed = useNotifications(authToken, framework && active, revision, activePanelId === 'notifications-jobs');
  const [recent, setRecent] = useState<Recent[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [result, setResult] = useState<{ sent: boolean; items: WorkItem[]; error?: boolean }>();
  const appInbox = framework && !!workspaceApp && !workspace && !!dock?.getPanel('overview')?.api.isVisible;
  const sent = enabled && tab === 1;
  // A burst of document changes should only trigger one inbox refresh.
  useEffect(() => {
    if (!framework || !active || !lastRealtimeEvent) return;
    const timer = window.setTimeout(() => setRevision(v => v + 1), 450);
    return () => window.clearTimeout(timer);
  }, [framework, active, lastRealtimeEvent]);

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
  }, [enabled, appInbox, workspaceApp, active, storefront, workPage, sent, revision, authToken, activePanelId === 'overview']);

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

  useEffect(() => {
    if (!dock || !active || enabled || changePage) return;
    const printing = () => window.matchMedia('print').matches ||
      !!document.querySelector('dialog.wb-print-dialog[open]');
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
  }, [dock, active, enabled, changePage]);

  function choose(next: HomePage) {
    if (next === 'home') {
      changePage?.(true);
      if (!section || section.path === '/apps') setStoreQuery('');
      return;
    }
    if (!enabled || !dock) return;
    if (dock.hasMaximizedGroup()) dock.exitMaximizedGroup();
    const overview = dock.getPanel('overview') ?? dock.addPanel({
      id: 'overview', title: 'Việc của tôi', component: 'overview',
    });
    overview.api.setActive();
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
  return {
    feed, portalInbox, onPortal: section?.path === '/portal', openDocument,
    notifications: feed.notifications, notificationError: feed.notificationError, unread: feed.unread,
    framework, enabled, active, storefront, storeQuery, setStoreQuery, choose,
    tab, setTab, query, setQuery, filter, setFilter, recent, reopen,
    refresh: () => setRevision(v => v + 1), revision, rows, appName, appItems: items.filter(item => item.app === workspaceApp),
    loading: result?.sent !== sent, error: result?.error, current: rows.find(row => row.id === selected) || rows[0],
    select: setSelected };
}

const HomeContext = createContext<ReturnType<typeof useHome> | null>(null);
export const useOptionalWorkHome = () => useContext(HomeContext);
export const useWorkHome = () => useOptionalWorkHome()!;
export function SurfaceVisibility({ visible, children }: React.PropsWithChildren<{ visible: boolean }>) {
  const home = useWorkHome();
  return <HomeContext.Provider value={{ ...home, active: home.active && visible }}>{children}</HomeContext.Provider>;
}
export function HomeProvider({ children, chooseLayout, enabled, dock, active, storefront = false, changePage }: React.PropsWithChildren<{
  storefront?: boolean; changePage?: (store: boolean) => void;
  chooseLayout: React.Ref<((layout: HomePage) => void)>;
  enabled: boolean; dock: DockviewApi | null; active: boolean;
}>) {
  const value = useHome(enabled, dock, active, storefront, changePage);
  React.useImperativeHandle(chooseLayout, () => value.choose, [value.choose]);
  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}

export function LayoutPicker() {
  const { commands } = useWorkbench();
  return <button className="wh-layout" type="button" onClick={() => commands.execute('workbench:reset-layout')}>
    <IconLayout /> Đặt lại bố cục
  </button>;
}

function RecentWork() {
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
  const create=useDocumentCreation();
  const {refresh}=useWorkHome();
  const docs = (documents ?? metadata.getDocTypes()).filter(doc=>canCreate(doc,principal,permissions));
  if (!docs.length||!create) return null;
  return <Dropdown trigger="click" position={documents ? 'bl' : 'br'} droplist={
    <Menu style={{ maxHeight: '50vh', overflowY: 'auto' }} onClickMenuItem={index => create(docs[Number(index)],refresh)}>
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

function WorkList({ onSelect }: { onSelect: () => void }) {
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
      <Button type="text" aria-label="Làm mới công việc" icon={<IconRefresh />} onClick={home.refresh} />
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
          return <button type="button" className="wh-row" key={row.id} aria-pressed={selected} onClick={() => { home.select(row.id); onSelect(); }}>
            <Icon className="wh-symbol" />
            <span><strong>{row.body || metadata.getDocType(row.app, row.doctype)?.label || row.doctype}</strong><small>{home.appName(row)}{row.doc_no && '   ·   ' + row.doc_no}</small></span>
            {selected && <Tag color={row.status === 'submitted' ? 'green' : 'orange'}>{workStatus(row)}</Tag>}
            <time title={row.due_date ? 'Hạn xử lý' : 'Ngày gửi'}>{rowDay(row).split('-').reverse().join('/')}</time><IconRight />
          </button>;
        })}
      </React.Fragment>;
    })}
    {home.recent.length > 0 && <><h2>Mở gần đây</h2><RecentWork /></>}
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
  return <section ref={host} aria-label="Việc của tôi" className="ovf-work-page" data-compact={compact} data-empty={!home.current || undefined}>
    <div hidden={showDetail}><WorkList onSelect={() => setReading(compact)} /></div>
    {home.current && (!compact || showDetail) && <WorkInspector onBack={compact ? () => setReading(false) : undefined} />}
  </section>;
}

export function HomePanel() {
  const { enabled } = useWorkHome();
  return enabled ? <WorkPage /> : <OverviewPanel />;
}

function WorkInspector({ onBack }: { onBack?: () => void }) {
  const { current, enabled, active, revision } = useWorkHome();
  if (!enabled || !active || !current) return null;
  return <div className="wh-inspector">
    {onBack && <Button type="text" icon={<IconArrowLeft />} onClick={onBack}>Về danh sách</Button>}
    <WorkDetails key={current.id + ':' + revision} item={current} />
  </div>;
}
