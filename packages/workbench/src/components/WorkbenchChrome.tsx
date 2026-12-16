import { AccountPhoto } from '../identity/AccountPhoto';
import { OrganizationMenu } from '../OrganizationExperience';
import { StoreSearch, StoreSectionContext } from './Store';
import { serviceApps, serviceOrigin, type Runtime } from '../ServiceApps';
import type { BusinessWorkspace } from '../WorkspaceDock';
import { useWorkbench } from '../WorkbenchContext';
import { NotificationBell } from './NotificationBell';
import { ThemeButton, useAppearance } from './Appearance';
import { modulePresentation } from './modulePresentation';
import { useWorkHome } from './WorkHome';
import { ProductMark, BrandName, displayBrand } from './ProductMark';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './workspaceNavigation.css';
import {
  IconCamera, IconCodeSandbox, IconApps, IconHome, IconCode, IconMenuFold, IconMenuUnfold, IconSearch,
  IconSettings, IconNotification, IconDown, IconRight, IconUser, IconFile, IconPushpin,
  IconDashboard, IconFolder, IconSafe, IconBranch, IconTool, IconStorage,
  IconRefresh, IconClose, IconUserGroup, IconMessage, IconRobot, IconCommon, IconCloud, IconCompass, IconBook, IconList,
} from '@arco-design/web-react/icon';
import { DockviewDefaultTab, type IDockviewPanelHeaderProps } from 'dockview-react';
import type { WorkbenchModuleExtension } from '../WorkbenchApp';
import type { CommandRegistry } from '../registries';
import { panelKey, panelIdForDocType, normalizeSearchText } from '../registries';
import type { AppManifest, RegisteredDocType } from '../types';
import {
  clampSidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX,
  type WorkbenchMode, type WorkbenchPreferences, type WorkbenchTheme,
} from '../preferences';

type IconComponent = typeof IconHome;

const BUSINESS_ITEMS = [
  { id: 'overview', command: 'nav:overview', label: 'Tổng quan', icon: IconCommon },
  { id: 'reports', command: 'workbench:reports', label: 'Báo cáo & Dashboard', icon: IconDashboard },
  { id: 'notifications-jobs', command: 'workbench:notifications-jobs', label: 'Thông báo', icon: IconNotification },
];
const STUDIO_ITEMS = [
  { id: 'doctype-builder', command: 'workbench:doctype-builder', label: 'DocType Builder', icon: IconCode },
  { id: 'permissions', command: 'workbench:permissions', label: 'Phân quyền RBAC', icon: IconSafe },
  { id: 'reports', command: 'workbench:reports', label: 'Báo cáo & Dashboard', icon: IconDashboard },
  { id: 'workflow-designer', command: 'workbench:workflow-designer', label: 'Workflow Designer', icon: IconBranch },
  { id: 'notifications-jobs', command: 'workbench:notifications-jobs', label: 'Thông báo & Jobs', icon: IconNotification },
  { id: 'plugins', command: 'workbench:plugins', label: 'Plugin Manager', icon: IconTool },
  { id: 'platform-admin', command: 'workbench:platform-admin', label: 'Quản trị nền tảng', icon: IconSettings },
  { id: 'outbox', command: 'workbench:outbox', label: 'Outbox Events', icon: IconStorage },
];
const PANEL_ICONS: Record<string, IconComponent> = Object.fromEntries(
  [...BUSINESS_ITEMS, ...STUDIO_ITEMS].map((item) => [item.id, item.icon])
);

export function WorkbenchTab(props: IDockviewPanelHeaderProps) {
  const {workspace}=useWorkbench();
  const entry=workspace?.panels?.find(panel=>panelKey(workspace.id,panel.id)===props.api.id);
  const Header=entry?.dockTitle;
  if(Header)return <Header {...props}/>;
  const contributed=entry?.icon;
  const TabIcon = contributed ?? (props.api.id === 'cloud' ? IconCloud : props.api.id === 'assistant' ? IconRobot : PANEL_ICONS[props.api.id] ?? IconFile);
  return (
    <div className={entry?.tabEdge==='bottom'&&entry.hideSingleTab?'ovf-dock-tab ovg-tool-tab':'ovf-dock-tab'}>
      <TabIcon aria-hidden="true" className="ovf-tab-icon" />
      <DockviewDefaultTab {...props} />
    </div>
  );
}

interface ChromeProps {
  sourcePicker?: React.ReactNode;
  brandName: string;
  displayName?: string;
  organizationName?: string;
  showNotifications?: React.Ref<() => void>;
  brandSubtitle: string;
  mode: WorkbenchMode;
  preferences: WorkbenchPreferences;
  onThemeChange: (theme: WorkbenchTheme) => void;
  mobileNavOpen: boolean;
  onToggleMobile: () => void;
  sessionLabel: string;
  authenticated: boolean;
  onSession: () => void;
  onOpenApps?: () => void;
  onOpenOrganization?: () => void;
  onOverview: () => void;
  onPalette: () => void;
  onReset: () => void;
  resetDisabled?: boolean;
}

export function WorkbenchHeader({
  sourcePicker, brandName, brandSubtitle, organizationName, displayName, showNotifications, mode, preferences, onThemeChange, mobileNavOpen, onToggleMobile,
  sessionLabel, authenticated, onSession, onOpenApps, onOpenOrganization, onOverview, onPalette, onReset, resetDisabled,
}: ChromeProps) {
  const appearance = useAppearance();
  const { enabled, framework, storefront, storeQuery, setStoreQuery } = useWorkHome();
  const name = displayName?.trim();
  const accountName = (framework || onOpenApps) && name && !name.startsWith('identity:') ? name : undefined;
  const accountLabel = framework || onOpenApps ? 'Tài khoản của tôi' : sessionLabel;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!settingsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen]);

  return (
    <header className="topbar" data-framework={framework || undefined}>
      <div className="topbar-left">
        <button type="button" className="mobile-nav-toggle wb-icon-btn" aria-label="Menu điều hướng"
          aria-expanded={mobileNavOpen} aria-controls="workbench-nav" onClick={onToggleMobile}>
          <IconMenuUnfold aria-hidden="true" />
        </button>
        {framework && !enabled && <button type="button" className="wb-icon-btn wb-mobile-home"
          aria-label="Mở trang chủ" title="Trang chủ" onClick={onOverview}><i className="ovf-fluent-home" aria-hidden="true" /></button>}
        {!framework && onOpenApps && <button type="button" className="wb-icon-btn" aria-label="Trang chủ Framework"
          title="Trang chủ Framework" onClick={onOpenApps}><i className="ovf-fluent-home" aria-hidden="true" /></button>}
        <button type="button" className="wb-icon-btn wb-launch"
          aria-label={framework && onOpenApps ? storefront ? 'Mở bộ lọc ứng dụng của tôi' : 'Ứng dụng của tôi' : 'Về trang tổng quan'}
          title={framework && onOpenApps ? 'Ứng dụng của tôi' : 'Về trang tổng quan'}
          onClick={framework ? onOpenApps ?? onOverview : onOverview}><ProductMark /></button>
        <strong className="brand" title={displayBrand(brandName)}><BrandName name={brandName} /></strong>
        <span className="brand-meta" title={brandSubtitle}>{mode === 'studio' ? 'Developer Studio' : enabled ? 'Framework' : framework ? displayBrand(brandSubtitle).replace(/^OpenViệt /, '') : brandSubtitle}</span>
        {framework && (onOpenOrganization ? <OrganizationMenu name={organizationName} manage={onOpenOrganization} /> :
        <button type="button" className="wh-org" onClick={onOpenApps} title="Chọn tổ chức" aria-label="Chọn tổ chức">
          <IconUserGroup /><span>{organizationName || 'Tổ chức'}</span><IconDown />
        </button>)}
        {sourcePicker}
      </div>
      {storefront ? <StoreSearch query={storeQuery} onChange={setStoreQuery} /> : <button type="button" className="palette-trigger" aria-label="Tìm kiếm và bảng lệnh" onClick={onPalette}>
        <IconSearch aria-hidden="true" />
        <span>{enabled ? 'Tìm kiếm hoặc nhập lệnh' : 'Tìm kiếm ứng dụng, chứng từ, lệnh...'}</span>
        <kbd className="kbd kbd-dark">Ctrl+K</kbd>
      </button>}
      <div className="topbar-actions">
        {framework && <NotificationBell showNotifications={showNotifications} />}
        {appearance ? <ThemeButton /> : <div className="wb-settings" ref={settingsRef}>
          <button type="button" className="wb-icon-btn" aria-label="Cài đặt giao diện" title="Cài đặt giao diện"
            aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>
            <IconSettings aria-hidden="true" />
          </button>
          {settingsOpen && (
            <div className="wb-settings-popover" role="group" aria-label="Tùy chỉnh giao diện">
              <strong>Giao diện</strong>
              {([['enterprise', 'Enterprise'], ['light', 'Sáng'], ['dark', 'Tối']] as const).map(([value, label]) => (
                <label key={value} className="wb-theme-option">
                  <input type="radio" name="wb-theme" value={value}
                    checked={preferences.theme === value} onChange={() => onThemeChange(value)} />
                  {label}
                </label>
              ))}
              <button type="button" disabled={resetDisabled} className="nav-btn wb-settings-reset" onClick={() => { onReset(); setSettingsOpen(false); }}>
                <IconRefresh aria-hidden="true" /> Đặt lại bố cục
              </button>
            </div>
          )}
        </div>}
        <button type="button" className={'session-pill' + (authenticated ? ' is-authenticated' : '')}
          onClick={onSession} title={accountLabel} aria-label={accountLabel}>
          <span className="wb-avatar"><AccountPhoto>{accountName ? accountName.split(/\s+/).slice(-2).map(s => s[0]).join('').toUpperCase() : <IconUser aria-hidden="true" />}</AccountPhoto></span>
          <span className="wb-session-label">{accountName || accountLabel}</span>
          <IconDown aria-hidden="true" className="wb-session-chevron" />
        </button>
      </div>
    </header>
  );
}

interface NavigationProps {
  chat?: {open:boolean;count:number;toggle:()=>void};
  assistantOpen?: boolean;
  onCloseAssistant?: () => void;
  mode: WorkbenchMode;
  canUseStudio: boolean;
  preferences: WorkbenchPreferences;
  onModeChange: (mode: WorkbenchMode) => void;
  onToggleSidebar: () => void;
  onSidebarWidth: (width: number) => void;
  mobileNavOpen: boolean;
  onCloseMobile: () => void;
  activePanelId: string | null;
  commands: CommandRegistry;

  extensions: readonly WorkbenchModuleExtension[];
  workspaces: readonly BusinessWorkspace[];
  currentWorkspace?: BusinessWorkspace;
  productLabel?: string;
  services: Runtime[];
  serviceMenu?: {id:string; title:string; selected:boolean}[];
  filteredApps: { app: AppManifest; docs: RegisteredDocType[] }[];
  sidebarQuery: string;
  onSidebarQuery: (value: string) => void;
  loading: boolean;
  bootError: string;
}

// Keep each list's offset in this signed-in shell. A filtered list is temporary.
function useNavigationScroll(key: string | undefined, filtered: boolean, collapsed: boolean) {
  const offsets = useRef(new Map<string, number>());
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!key || collapsed || !ref.current) return;
    ref.current.scrollTop = filtered ? 0 : offsets.current.get(key) ?? 0;
  }, [key, filtered, collapsed]);
  const onScroll = ({ currentTarget }: React.UIEvent<HTMLDivElement>) => {
    if (key && !filtered && !collapsed && currentTarget.clientHeight) {
      offsets.current.set(key, currentTarget.scrollTop);
    }
  };
  return { ref, onScroll };
}

export function WorkbenchNavigation({
  mode, canUseStudio, preferences, onModeChange, onToggleSidebar, onSidebarWidth,
  mobileNavOpen, onCloseMobile, activePanelId, chat, assistantOpen, onCloseAssistant, commands, services, serviceMenu, extensions,
  workspaces, currentWorkspace, productLabel, filteredApps, sidebarQuery, onSidebarQuery, loading, bootError,
}: NavigationProps) {
  const { enabled, unread, storefront } = useWorkHome();
  const Navigation = currentWorkspace?.navigation;
  const { workspaceApp, metadata, moduleSettings } = useWorkbench();
  const currentApp = workspaceApp && !workspaces.length && !serviceMenu && mode === 'business'
    ? metadata.getApps().find(app => app.id === workspaceApp) : undefined;
  const navigationLabel = currentApp?.label || productLabel;
  const moduleKey = workspaces.length && mode === 'business'
    ? JSON.stringify([workspaceApp || 'product', moduleSettings?.company]) : undefined;
  const [pinFailure, setPinFailure] = useState<string>();
  async function togglePin(id: string) {
    if (!moduleSettings || moduleSettings.busy) return;
    setPinFailure(undefined);
    const {pins} = moduleSettings;
    const next = pins.includes(id) ? pins.filter(pin => pin !== id) : [...pins, id];
    try {
      if (!await moduleSettings.setPins(next)) setPinFailure(moduleKey);
    } catch { setPinFailure(moduleKey); }
  }
  const itemKey = moduleKey && JSON.stringify([moduleKey, currentWorkspace?.id]);
  const moduleScroll = useNavigationScroll(moduleKey, !!sidebarQuery, preferences.sidebarCollapsed);
  const itemScroll = useNavigationScroll(itemKey, !!sidebarQuery, preferences.sidebarCollapsed);
  const canvasOnly = serviceMenu?.length === 0;
  const installed = commands.list().filter(command => command.id.startsWith('app:'));
  const section = React.useContext(StoreSectionContext);
  const exploring = !section || section.path === '/apps';
  const inApp = commands.list().some(command => command.id === 'nav:framework');
  const utilities = commands.list().some(command => command.id === 'nav:assistant') && <div className="wh-utilities" role="group" aria-label="Tiện ích">
    {commands.list().some(command => command.id === 'nav:work') && <button type="button" aria-label="Mở Việc của tôi" title="Việc của tôi"
      aria-pressed={activePanelId === 'work' || (enabled && !storefront && activePanelId === 'overview')} onClick={() => { onCloseMobile(); commands.execute('nav:work'); }}>
      <IconList /><span>Công việc</span>
    </button>}
    {commands.list().some(command => command.id === 'nav:cloud') && <button type="button" aria-label="OpenVietCloud" title="OpenViệt Cloud · Kho tệp dùng chung"
      aria-pressed={activePanelId === 'cloud'} onClick={() => commands.execute('nav:cloud')}>
      <IconCloud /><span>Cloud</span>
    </button>}
    {chat && <button type="button" className="tc-toggle" aria-label="Chat nhóm" title="Chat nhóm"
      aria-expanded={chat.open} aria-pressed={chat.open} onClick={chat.toggle}>
      <IconMessage/><span>Chat</span>{chat.count>0&&<b className="tc-badge">{chat.count>99?'99+':chat.count}</b>}
    </button>}
    <button type="button" aria-label="OpenViet AI" title={assistantOpen ? "Thu gọn OpenViệt AI" : "Mở OpenViệt AI"}
      aria-expanded={assistantOpen} aria-pressed={assistantOpen ?? (activePanelId === 'assistant')}
      onClick={() => assistantOpen ? onCloseAssistant?.() : commands.execute('nav:assistant')}>
      <IconRobot /><span>AI</span>
    </button>

  </div>;
  const [filterOpen, setFilterOpen] = useState(false);
  const [collapsedApps, setCollapsedApps] = useState<Set<string>>(() => new Set());
  const searchRef = useRef<HTMLInputElement>(null);
  const toggleApp = (appId: string) => {
    setCollapsedApps((prev) => {
      const next = new Set(prev);
      if (next.has(appId)) next.delete(appId); else next.add(appId);
      return next;
    });
  };
  const openMode = (next: WorkbenchMode) => {
    onModeChange(next);
    if (preferences.sidebarCollapsed) onToggleSidebar();
  };
  useEffect(() => {
    if (!mobileNavOpen || !window.matchMedia('(max-width: 768px)').matches) return;
    searchRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileNavOpen, onCloseMobile]);
  const selectedPanel=activePanelId?.startsWith('record:')
    ? 'doctype:'+activePanelId.split(':').slice(1,3).join(':') : activePanelId;
  const navButton = (id: string, command: string, label: string, Icon: IconComponent) => (
    <button key={id} type="button" className={'nav-btn' + (selectedPanel === id ? ' is-active' : '')}
      aria-current={selectedPanel === id ? 'page' : undefined} title={label}
      onClick={() => { onCloseMobile(); commands.execute(command); }}>
      <Icon aria-hidden="true" className="wb-nav-icon" /><span className="nav-btn-label">{label}</span>
      {(enabled || inApp) && id === 'notifications-jobs' && unread > 0 && <b className="wh-count">{unread}</b>}
    </button>
  );
  const items = (mode === 'studio' ? STUDIO_ITEMS : BUSINESS_ITEMS)
    .filter(item => commands.list().some(command => command.id === item.command));

  return (
    <>
      <aside className="wb-activity" aria-label="Thanh công cụ không gian">
        <button type="button" className={'wb-rail-btn' + (enabled && exploring && storefront ? ' is-active' : '')} title={inApp || enabled ? "Trang chủ" : "Tổng quan"} aria-label={inApp || enabled ? "Mở trang chủ" : "Mở tổng quan"}
          onClick={() => inApp ? commands.execute('nav:framework') : enabled ? commands.execute('nav:home') : commands.execute('nav:overview')}><i className="ovf-fluent-home" aria-hidden="true" /><span>{inApp || enabled ? 'Trang chủ' : 'Tổng quan'}</span></button>
        {mode === 'studio' || (!enabled && !inApp) ? <button type="button" className="wb-rail-btn"
          title="Business Workbench" aria-label="Business Workbench" onClick={() => openMode('business')}><IconCommon /></button> :
          <div className="ovf-installed" role="group" aria-label="Ứng dụng đã cài">
            {installed.map(item => {
              const gis = /gis/i.test(item.title), erp = /erp/i.test(item.title);
              const short = item.title.match(/\(([A-Z]{2,5})\)/)?.[1];
              const Glyph = item.id === 'app:openviet_cad' ? IconTool : item.id === 'app:openviet_3d' ? IconCodeSandbox : item.id === 'app:openviet_flycam' ? IconCamera :
                gis ? IconCompass : erp ? IconBook : short === 'HRM' ? IconUserGroup : IconApps;
              return <button type="button" key={item.id} data-application={item.id.slice(4)} className={gis ? 'is-gis' : erp ? 'is-erp' : ''}
                title={item.title} aria-label={'Mở ' + item.title} aria-pressed={'app:' + workspaceApp === item.id}
                onClick={() => commands.execute(item.id)}>
                <Glyph /><span>{gis ? 'GIS' : erp ? 'ERP' : short || item.title.replace(/^OpenViet */i,'')}</span>
              </button>;
            })}
            {!storefront && services.filter(row => row.enabled && !serviceOrigin(row)).map(row => {
              const item = serviceApps.find(app => app.id === row.app_id);
              return item && <button key={row.app_id} type="button" disabled title={item.title + ' · Chưa sẵn sàng'}>
                <IconApps /><span>{item.badge}</span>
              </button>;
            })}
          </div>}
        {canUseStudio && !storefront && (
          <button type="button" className={'wb-rail-btn' + (mode === 'studio' ? ' is-active' : '')}
            title="Developer Studio" aria-label="Developer Studio" aria-pressed={mode === 'studio'}
            onClick={() => openMode('studio')}><IconCode aria-hidden="true" /><span>Studio</span></button>
        )}
        <div className="wb-rail-spacer" />
        {utilities}
        {!canvasOnly && <button type="button" className="wb-rail-btn" aria-label={preferences.sidebarCollapsed ? 'Mở thanh điều hướng' : 'Thu gọn thanh điều hướng'}
          title={preferences.sidebarCollapsed ? 'Mở thanh điều hướng' : 'Thu gọn thanh điều hướng'}
          aria-expanded={!preferences.sidebarCollapsed} aria-controls="workbench-nav" onClick={onToggleSidebar}>
          {preferences.sidebarCollapsed ? <IconMenuUnfold aria-hidden="true" /> : <IconMenuFold aria-hidden="true" />}
        </button>}
      </aside>
      {mobileNavOpen && <button type="button" className="wb-mobile-scrim" aria-label="Đóng menu điều hướng" onClick={onCloseMobile} />}
      {!canvasOnly && <nav id="workbench-nav" data-application={currentApp?.id ?? (productLabel ? workspaceApp || 'product' : undefined)} aria-label="Phân hệ và DocType"
        className={'sidebar' + (mobileNavOpen ? ' is-open' : '') + (preferences.sidebarCollapsed ? ' is-collapsed' : '')}
        style={{ '--wb-sidebar-width': preferences.sidebarWidth + 'px' } as React.CSSProperties}>
        <div className="wb-sidebar-heading">
          <span className={productLabel ? 'wb-product-label' : undefined} title={navigationLabel}>{mode === 'studio' ? 'Developer Studio' : enabled ? 'Điều hướng' : navigationLabel || 'Nghiệp vụ'}</span>
          {(enabled || navigationLabel) && <button type="button" className="wb-icon-btn" aria-label="Tìm phân hệ" aria-expanded={filterOpen}
            onClick={() => { setFilterOpen(!filterOpen); onSidebarQuery(''); if (!filterOpen) requestAnimationFrame(() => searchRef.current?.focus()); }}><IconSearch /></button>}
          <button type="button" className="wb-mobile-close wb-icon-btn" aria-label="Đóng điều hướng" onClick={onCloseMobile}><IconClose /></button>
        </div>
        {mobileNavOpen && utilities}
        {canUseStudio && !storefront && (
          <div className="wb-mobile-modes" role="group" aria-label="Chế độ làm việc">
            <button type="button" aria-pressed={mode === 'business'} onClick={() => openMode('business')}>{productLabel || 'Nghiệp vụ'}</button>
            <button type="button" aria-pressed={mode === 'studio'} onClick={() => openMode('studio')}>Studio</button>
          </div>
        )}
        {((!enabled && !navigationLabel) || filterOpen || mobileNavOpen || sidebarQuery) && <search className="sidebar-search">
          <IconSearch aria-hidden="true" className="wb-search-icon" />
          <label htmlFor="sidebar-filter" className="visually-hidden">Lọc DocType trong thanh điều hướng</label>
          <input ref={searchRef} id="sidebar-filter" type="search" className="sidebar-filter-input"
            placeholder="Tìm phân hệ..." autoComplete="off" spellCheck={false}
            value={sidebarQuery} onChange={(e) => onSidebarQuery(e.target.value)} onKeyDown={event => { if (event.key === 'Escape' && sidebarQuery) { event.stopPropagation(); onSidebarQuery(''); } }} />
        </search>}
        <div className="wb-nav-scroll" data-workspaces={moduleKey ? true : undefined}>
          <div className="nav-section">
            <div className="caption">{mode === 'studio' ? 'Công cụ nền tảng' : 'Không gian'}</div>
            {inApp && ((!currentApp && !workspaces.length) || mobileNavOpen) && navButton('framework', 'nav:framework', 'Trang chủ', IconHome)}
            {mode === 'studio' && navButton('overview', 'nav:overview', 'Tổng quan', IconHome)}
            {enabled ? <>
              {([
                ['home', 'Trang chủ', IconHome],
                ['work', 'Việc của tôi', IconList],
              ] as const).map(([id, label, Icon]) => {
                const selected = id === 'home' ? exploring && storefront : activePanelId === 'work' || (!storefront && activePanelId === 'overview');
                return <button key={id} type="button" className={'nav-btn' + (selected ? ' is-active' : '')}
                  aria-current={selected ? 'page' : undefined} onClick={() => { commands.execute('nav:' + id); onCloseMobile(); }}>
                  <Icon /> {label}
                </button>;
              })}
              {navButton('notifications-jobs', 'workbench:notifications-jobs', 'Thông báo', IconNotification)}

            </> : items.map((item) => navButton(item.id, item.command, item.label, item.icon))}
          </div>
          {serviceMenu && <div className="nav-section ovf-business-list">
            {serviceMenu.filter(item => normalizeSearchText(item.title).includes(normalizeSearchText(sidebarQuery)))
              .map(item => <button key={item.id} type="button" className={'nav-btn' + (item.selected ? ' is-active' : '')}
                aria-current={item.selected ? 'page' : undefined} onClick={() => commands.execute('service:' + item.id)}>
                {React.createElement(item.id.startsWith('workspace:') ? IconApps : item.id === 'workbench:session' ? IconUser : IconFile,
                  {className:'wb-nav-icon'})}<span className="nav-btn-label">{item.title}</span>
              </button>)}
          </div>}
          {moduleKey && <div className="caption">Phân hệ</div>}
          {moduleKey && <div {...moduleScroll} className="nav-section ovf-business-list">
            {workspaces.filter(item => !sidebarQuery || normalizeSearchText(item.title + ' ' + (item.keywords ?? []).join(' ')).includes(normalizeSearchText(sidebarQuery))).map(item => {
              const pinned = !!moduleSettings?.pins.includes(item.id);
              const pinLabel = (pinned ? 'Bỏ ghim ' : 'Ghim ') + item.title;
              return <div key={item.id} className={moduleSettings ? 'wb-module-row' : undefined}>
                <button title={item.title} type="button" className={'nav-btn' + (item === currentWorkspace ? ' is-active' : '')}
                  aria-current={item === currentWorkspace ? 'page' : undefined} onClick={() => commands.execute('workspace:' + item.id)}>
                  {React.createElement(item.icon ?? IconApps, { className: "wb-nav-icon" })}<span className="nav-btn-label">{item.title}</span>
                </button>
                {moduleSettings && <button type="button" className="wb-module-pin" title={pinLabel} aria-label={pinLabel}
                  aria-pressed={pinned} aria-disabled={moduleSettings.busy} onClick={() => void togglePin(item.id)}>
                  <IconPushpin aria-hidden="true" />
                </button>}
              </div>;
            })}
          </div>}
          <div {...itemScroll} className="wb-workspace-items" key={itemKey ?? 'default'}>
          {moduleSettings && moduleKey && pinFailure === moduleKey &&
            <div role="alert" className="sidebar-status wb-error">{moduleSettings.error || 'Không lưu được ghim. Thử lại.'}</div>}
          {currentWorkspace && (Navigation ? <Navigation /> : !!currentWorkspace.panels?.length && <div className="nav-section">
            <div className="caption">{currentWorkspace.title}</div>
            {currentWorkspace.panels?.map(panel => {
              const id = panelKey(currentWorkspace.id, panel.id);
              if (sidebarQuery && !normalizeSearchText(panel.title).includes(normalizeSearchText(sidebarQuery))) return null;
              return navButton(id, id, panel.title, panel.icon ?? IconFile);
            })}
          </div>)}
          {extensions.length > 0 && (
            <div className="nav-section">
              <div className="caption">Phân hệ</div>
              {extensions.map((ext) => navButton(ext.id, 'ext:' + ext.id, ext.title, IconApps))}
            </div>
          )}
          {loading && <div className="sidebar-status" role="status">Đang nạp ứng dụng...</div>}
          {bootError && <div className="sidebar-status wb-error" role="alert">{bootError}</div>}
          {(enabled || inApp) && mobileNavOpen && <div className="nav-section">{installed.map(item => navButton(item.id, item.id, item.title, IconApps))}</div>}
          {filteredApps.map(({ app, docs }) => {

            const expanded = Boolean(sidebarQuery.trim()) || !collapsedApps.has(app.id);
            return (
              <div key={app.id} className="nav-section wb-app-section">
                <button type="button" className="wb-app-heading" aria-expanded={expanded}
                  onClick={() => toggleApp(app.id)} disabled={Boolean(sidebarQuery.trim())}
                  title={app.label}>
                  {expanded ? <IconDown aria-hidden="true" /> : <IconRight aria-hidden="true" />}
                  {!currentApp && (enabled ? <IconApps /> : <IconFolder aria-hidden="true" />)}
                  <span className="nav-btn-label">{currentApp?.id === app.id ? 'Phân hệ' : app.label}</span><span className="wb-app-count">{docs.length}</span>
                </button>
                {expanded && (
                  <ul className="nav-list wb-doc-list">
                    {docs.map((doc) => {
                      const id = panelIdForDocType(doc.app, doc.name);
                      return <li key={id}>{navButton(id, id, doc.label, currentApp ? modulePresentation(doc).icon : IconFile)}</li>;
                    })}
                  </ul>
                )}
              </div>
            );
          })}
          {enabled && canUseStudio && navButton('marketplace', 'application:marketplace', 'Quản lý ứng dụng', IconSettings)}
          {!loading && !serviceMenu && !workspaces.length && sidebarQuery.trim() && filteredApps.length === 0 && (
            <div className="sidebar-status">Không tìm thấy phân hệ phù hợp.</div>
          )}
          </div>
        </div>
      </nav>}
      {!canvasOnly && !preferences.sidebarCollapsed && (
        <div className="wb-sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="Thay đổi chiều rộng điều hướng"
          aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={preferences.sidebarWidth} tabIndex={0}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
            e.preventDefault();
            const width = e.key === 'Home' ? SIDEBAR_MIN : e.key === 'End' ? SIDEBAR_MAX
              : preferences.sidebarWidth + (e.key === 'ArrowRight' ? 12 : -12);
            onSidebarWidth(clampSidebarWidth(width));
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            onSidebarWidth(clampSidebarWidth(e.clientX - (e.currentTarget.previousElementSibling?.getBoundingClientRect().left ?? e.clientX)));
          }}
          onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }}
        />
      )}
    </>
  );
}
