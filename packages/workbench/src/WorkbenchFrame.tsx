import type { ComponentProps, ReactNode } from 'react';
import { useGuestControls, type useServiceWorkspaces } from './ServiceWorkspace';
import { useWorkbench } from './WorkbenchContext';
import type { useWorkbenchFrame } from './useWorkbenchFrame';
import { WorkspaceStack } from './WorkspaceDock';
import { WorkbenchHeader, WorkbenchNavigation } from './components/WorkbenchChrome';
import { principalHasRole } from './roles';
import { Store } from './components/Store';
import { LayoutPicker, useWorkHome } from './components/WorkHome';
import { CommandPalette } from './components/CommandPalette';
import { AIConnectionProvider } from './components/AIConnection';

type FrameProps = {storePaused?:boolean} & Pick<ComponentProps<typeof WorkbenchHeader>,
  'showNotifications' | 'brandName' | 'brandSubtitle' | 'sessionLabel' | 'authenticated' | 'onOpenApps' | 'onOpenOrganization' | 'mode' | 'resetDisabled'
> & Partial<Pick<ComponentProps<typeof WorkbenchNavigation>,
  'canUseStudio' | 'services' | 'filteredApps' | 'loading' | 'bootError'
>> & {
  frame: ReturnType<typeof useWorkbenchFrame>;
  active?: boolean;
  home?: boolean;
  online: boolean;
  status: ReactNode;
  summary?: ReactNode;
  detail?: ReactNode;
  aiScope?: string;
  dock: Omit<ComponentProps<typeof WorkspaceStack>, 'visible' | 'dark' | 'home'>;
  hosted?: ReturnType<typeof useServiceWorkspaces>;
  toolbar?: ReactNode;
  placeholder?: ReactNode;
  children?: ReactNode;
};

/** Products supply a workspace and a session adapter. Framework owns the entire outer frame. */
export function WorkbenchFrame({
  frame, active = true, home = false, storePaused, mode, canUseStudio = false,
  services = [], filteredApps = [], loading = false, bootError = '',
  online, status, summary, detail, aiScope, dock, toolbar, placeholder, hosted, children, ...header
}: FrameProps) {
  const {
    commands, metadata, activePanelId, workspaceApp, workspace, workspaces = [], extensions = [],
    organizationName, displayName, principal, authToken, openPalette, openSessionDialog,
  } = useWorkbench();
  const { preferences, mobileNavOpen, setMobileNavOpen, closeMobile } = frame;
  const guest = useGuestControls(commands, activePanelId, workspace?.id, !!header.resetDisabled, frame.setTheme, openSessionDialog);
  const service = hosted?.current;
  const { storefront, storeQuery, setStoreQuery } = useWorkHome();
  const actions = new Map<string, () => void>();
  if (storefront) for (const item of commands.list()) {
    if (item.id.startsWith('app:') || ['nav:work', 'nav:cloud', 'nav:assistant'].includes(item.id)) actions.set(item.id.slice(4), () => commands.execute(item.id));
  }
  const stack = <WorkspaceStack {...dock} visible={active && !service} home={home} dark={preferences.theme === 'dark'} />;
  return (
    <div className="shell ovf-workbench" data-theme={preferences.theme} data-mode={mode}
      data-home={home || !!workspaceApp || !!workspaces.length || undefined} data-app-scope={workspaceApp}>
      <a href="#workbench-main" className="skip-link visually-hidden">Chuyển tới không gian làm việc</a>
      {active && !guest && <WorkbenchHeader {...header} mode={mode}
        organizationName={organizationName} displayName={displayName || principal?.user_id}
        preferences={preferences} onThemeChange={frame.setTheme}
        mobileNavOpen={mobileNavOpen} onToggleMobile={() => setMobileNavOpen(prev => !prev)}
        onSession={openSessionDialog} onOverview={() => commands.execute(workspaceApp && header.onOpenApps ? 'nav:framework' : home ? 'nav:home' : 'nav:overview')}
        onPalette={openPalette} onReset={() => commands.execute('workbench:reset-layout')} />}
      <div className="body">
        {active && !guest && <WorkbenchNavigation mode={mode} canUseStudio={canUseStudio}
          workspaces={workspaces} currentWorkspace={workspace} preferences={preferences}
          onModeChange={frame.setMode} onToggleSidebar={frame.toggleSidebar}
          onSidebarWidth={frame.setSidebarWidth} mobileNavOpen={mobileNavOpen} onCloseMobile={closeMobile}
          serviceMenu={service ? hosted?.menu.items : undefined}
          activePanelId={storefront ? null : activePanelId} commands={commands} services={services} extensions={extensions}
          filteredApps={filteredApps} sidebarQuery={frame.sidebarQuery} onSidebarQuery={frame.setSidebarQuery}
          loading={loading} bootError={bootError} />}
        <main id={active ? 'workbench-main' : undefined} className="workspace" data-service={service} tabIndex={-1}>
          {storefront && <Store paused={storePaused} query={storeQuery} setQuery={setStoreQuery} actions={actions} installed={metadata.getApps()} adminToken={principalHasRole(principal, 'admin') ? authToken : undefined} />}
          {toolbar && <div className="ovf-workspace-tools" role="toolbar" aria-label={header.brandName}>{toolbar}</div>}
          {placeholder ?? (aiScope ? <AIConnectionProvider key={aiScope}>{stack}</AIConnectionProvider> : stack)}
          {hosted?.views}
        </main>
      </div>
      {!service && !storefront && <footer className="statusbar">
        <span className="wb-status-main">
          <span className={'wb-status-dot' + (online ? ' is-online' : '')} aria-hidden="true" />
          {status}
          {summary && <><span className="wb-status-separator" />{summary}</>}
        </span>
        {home ? <LayoutPicker /> : <span className="wb-status-detail">{detail}</span>}
      </footer>}
      <CommandPalette open={active && frame.paletteOpen} onClose={() => frame.setPaletteOpen(false)}
        commands={commands} studioMode={mode === 'studio'} />
      {children}
    </div>
  );
}
