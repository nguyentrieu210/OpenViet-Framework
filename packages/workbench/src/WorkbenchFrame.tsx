import {DocumentCreationProvider} from './components/DocTypePanel';
import { TeamChat } from './components/TeamChat';
import { Fragment, useState, type ComponentProps, type ReactNode } from 'react';
import { useGuestControls, type useServiceWorkspaces } from './ServiceWorkspace';
import { useWorkbench } from './WorkbenchContext';
import type { useWorkbenchFrame } from './useWorkbenchFrame';
import { WorkspaceStack } from './WorkspaceDock';
import { WorkbenchHeader, WorkbenchNavigation } from './components/WorkbenchChrome';
import { principalHasRole } from './roles';
import { Store } from './components/Store';
import { LayoutPicker, useWorkHome, WorkPage } from './components/WorkHome';
import { CommandPalette } from './components/CommandPalette';
import { AssistantRail, type useAssistantRail } from './components/AssistantRail';
import { SelectionProvider } from './components/TableAssistant';
import { CloudPanel } from './components/CloudPanel';
import './framework-pages.css';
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
  frameworkPage?: 'cloud' | 'work';
  assistantRail?: ReturnType<typeof useAssistantRail>;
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
  online, status, summary, detail, aiScope, frameworkPage, assistantRail, dock, toolbar, placeholder, hosted, children, ...header
}: FrameProps) {
  const {
    commands, metadata, activePanelId, workspaceApp, workspace, workspaces = [], extensions = [],
    organizationName, displayName, principal, authToken, openPalette, openSessionDialog,
  } = useWorkbench();
  const { preferences, mobileNavOpen, setMobileNavOpen, closeMobile } = frame;
  const guest = useGuestControls(commands, activePanelId, workspace?.id, !!header.resetDisabled, frame.setTheme, openSessionDialog);
  const service = hosted?.current;
  const [chatCount,setChatCount]=useState(0);
  const chatEnabled=active && !guest && assistantRail && authToken && principal?.can_access_workbench!==false && principal;
  const chatOpen=assistantRail?.value.panel==='chat';
  const { storefront, storeQuery, setStoreQuery } = useWorkHome();
  const actions = new Map<string, () => void>();
  if (storefront) for (const item of commands.list()) {
    if (item.id.startsWith('app:') || ['nav:work', 'nav:cloud', 'nav:assistant'].includes(item.id)) actions.set(item.id.slice(4), () => commands.execute(item.id));
  }
  const stack = <>
    {frameworkPage && <div className="ovf-framework-page" data-page={frameworkPage}>
      {frameworkPage === 'work' ? <WorkPage /> : <CloudPanel />}
    </div>}
    <WorkspaceStack {...dock} visible={active && !service && !storefront} home={home}
      framework={!!assistantRail} dark={preferences.theme === 'dark'} />
  </>;
  const Selection = assistantRail ? SelectionProvider : Fragment;
  const content = <Selection><DocumentCreationProvider>
    <main id={active ? 'workbench-main' : undefined} className="workspace" data-service={service} tabIndex={-1}>
      {storefront && !frameworkPage && <Store paused={storePaused} query={storeQuery} setQuery={setStoreQuery} actions={actions} installed={metadata.getApps()} adminToken={principalHasRole(principal, 'admin') ? authToken : undefined} />}
      {toolbar && <div className="ovf-workspace-tools" role="toolbar" aria-label={header.brandName}>{toolbar}</div>}
      {placeholder ?? stack}
      {hosted?.views}
    </main>
    {active && !guest && assistantRail && <AssistantRail rail={assistantRail} />}
    {chatEnabled && assistantRail && principal && <TeamChat key={aiScope} rail={assistantRail} token={authToken}
      user={principal.user_id} organization={organizationName} setCount={setChatCount}/>}
  </DocumentCreationProvider></Selection>;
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
          productLabel={service === 'openviet_erp' ? 'Quản trị doanh nghiệp' : workspaces.length ? header.brandSubtitle : undefined}
          onModeChange={frame.setMode} onToggleSidebar={frame.toggleSidebar}
          onSidebarWidth={frame.setSidebarWidth} mobileNavOpen={mobileNavOpen} onCloseMobile={closeMobile}
          serviceMenu={service ? hosted?.menu.items : undefined}
          chat={chatEnabled && assistantRail ? {open:chatOpen,count:chatCount,toggle:()=>{
            closeMobile();
            if(chatOpen)assistantRail.close();else assistantRail.update({panel:'chat'});
          }}:undefined}
          assistantOpen={assistantRail?.visible} onCloseAssistant={assistantRail?.close}
          activePanelId={frameworkPage ?? (storefront ? null : activePanelId)} commands={commands} services={services} extensions={extensions}
          filteredApps={filteredApps} sidebarQuery={frame.sidebarQuery} onSidebarQuery={frame.setSidebarQuery}
          loading={loading} bootError={bootError} />}
        {aiScope ? <AIConnectionProvider key={aiScope}>{content}</AIConnectionProvider> : content}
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
