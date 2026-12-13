import type { ComponentProps, ReactNode } from 'react';
import { useWorkbench } from './WorkbenchContext';
import type { useWorkbenchFrame } from './useWorkbenchFrame';
import { WorkspaceStack } from './WorkspaceDock';
import { WorkbenchHeader, WorkbenchNavigation } from './components/WorkbenchChrome';
import { LayoutPicker } from './components/WorkHome';
import { CommandPalette } from './components/CommandPalette';
import { AIConnectionProvider } from './components/AIConnection';

type FrameProps = Pick<ComponentProps<typeof WorkbenchHeader>,
  'brandName' | 'brandSubtitle' | 'sessionLabel' | 'authenticated' | 'onOpenApps' | 'mode' | 'resetDisabled'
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
  toolbar?: ReactNode;
  placeholder?: ReactNode;
  children?: ReactNode;
};

/** Products supply a workspace and a session adapter. Framework owns the entire outer frame. */
export function WorkbenchFrame({
  frame, active = true, home = false, mode, canUseStudio = false,
  services = [], filteredApps = [], loading = false, bootError = '',
  online, status, summary, detail, aiScope, dock, toolbar, placeholder, children, ...header
}: FrameProps) {
  const {
    commands, activePanelId, workspaceApp, workspace, workspaces = [], extensions = [],
    organizationName, displayName, principal, openPalette, openSessionDialog,
  } = useWorkbench();
  const { preferences, mobileNavOpen, setMobileNavOpen, closeMobile } = frame;
  const stack = <WorkspaceStack {...dock} visible={active} home={home} dark={preferences.theme === 'dark'} />;
  return (
    <div className="shell ovf-workbench" data-theme={preferences.theme} data-mode={mode}
      data-home={home || !!workspaceApp || !!workspaces.length || undefined} data-app-scope={workspaceApp}>
      <a href="#workbench-main" className="skip-link visually-hidden">Chuyển tới không gian làm việc</a>
      {active && <WorkbenchHeader {...header} mode={mode}
        organizationName={organizationName} displayName={displayName || principal?.user_id}
        onNotifications={() => commands.execute('workbench:notifications-jobs')}
        preferences={preferences} onThemeChange={frame.setTheme}
        mobileNavOpen={mobileNavOpen} onToggleMobile={() => setMobileNavOpen(prev => !prev)}
        onSession={openSessionDialog} onOverview={() => commands.execute('nav:overview')}
        onPalette={openPalette} onReset={() => commands.execute('workbench:reset-layout')} />}
      <div className="body">
        {active && <WorkbenchNavigation mode={mode} canUseStudio={canUseStudio}
          workspaces={workspaces} currentWorkspace={workspace} preferences={preferences}
          onModeChange={frame.setMode} onToggleSidebar={frame.toggleSidebar}
          onSidebarWidth={frame.setSidebarWidth} mobileNavOpen={mobileNavOpen} onCloseMobile={closeMobile}
          activePanelId={activePanelId} commands={commands} services={services} extensions={extensions}
          filteredApps={filteredApps} sidebarQuery={frame.sidebarQuery} onSidebarQuery={frame.setSidebarQuery}
          loading={loading} bootError={bootError} />}
        <main id={active ? 'workbench-main' : undefined} className="workspace" tabIndex={-1}>
          {toolbar && <div className="ovf-workspace-tools" role="toolbar" aria-label={header.brandName}>{toolbar}</div>}
          {placeholder ?? (aiScope ? <AIConnectionProvider key={aiScope}>{stack}</AIConnectionProvider> : stack)}
        </main>
      </div>
      <footer className="statusbar">
        <span className="wb-status-main">
          <span className={'wb-status-dot' + (online ? ' is-online' : '')} aria-hidden="true" />
          {status}
          {summary && <><span className="wb-status-separator" />{summary}</>}
        </span>
        {home ? <LayoutPicker /> : <span className="wb-status-detail">{detail}</span>}
      </footer>
      <CommandPalette open={active && frame.paletteOpen} onClose={() => frame.setPaletteOpen(false)}
        commands={commands} studioMode={mode === 'studio'} />
      {children}
    </div>
  );
}
