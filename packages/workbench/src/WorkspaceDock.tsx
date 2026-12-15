import {reconcileDetails, showDetail} from './components/doctype/recordDetail';
import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { SelectionProvider } from './components/TableAssistant';
import { DockviewReact, themeDark, themeLight, type DockviewApi, type IDockviewPanelProps } from 'dockview-react';
import { clearPersistedLayout, loadPersistedLayout, savePersistedLayout } from './layout';
import { WorkbenchContext, useWorkbench } from './WorkbenchContext';
import { panelKey, panelIdForDocType } from './registries';
import { WorkbenchTab } from './components/WorkbenchChrome';
import { HomePanel, SurfaceVisibility, useWorkHome } from './components/WorkHome';
import {hasDocumentDrafts} from './components/DocTypePanel';
import {PanelDirectory} from './components/doctype/OpenPanels';
import { AppHome } from './components/AppHome';
import type { WorkbenchModuleExtension } from './WorkbenchApp';

export interface WorkspacePanel extends WorkbenchModuleExtension {
  /** Defaults to a tab in the first group. References an earlier panel in this workspace. */
  placement?: { relativeTo: string; direction: 'within' | 'left' | 'right' | 'above' | 'below'; size?: number };
  dockTitle?: React.ComponentType<import('dockview-react').IDockviewPanelHeaderProps>;
  minimumHeight?: number;
  initiallyClosed?: boolean;
  initiallyActive?: boolean;
  hideSingleTab?: boolean;
  tabEdge?: 'top'|'bottom';
  icon?: typeof import('@arco-design/web-react/icon').IconHome;
}

/** Trusted UI contributed by the application bundle. No executable code comes from metadata. */
export interface BusinessWorkspace {
  /** Per-document presentation defaults. Published field overrides take precedence. */
  formGroups?: Record<string, readonly {title:string; fields:readonly string[]; summary?:boolean}[]>;
  id: string;
  title: string;
  keywords?: string[];
  icon?: React.ComponentType<{ className?: string }>;
  panels?: readonly WorkspacePanel[];
  documents?: readonly { app: string; name: string }[];
  /** Use the Framework list, creation dialog and right-hand document editor. */
  splitDocuments?: boolean;
  /** Keep desktop split panes on short screens. */
  desktopSplit?: boolean;
  /** Let the main canvas absorb space released when a side group closes. */
  canvasPanel?: string;
  provider?: React.ComponentType<React.PropsWithChildren>;
  toolbar?: React.ComponentType;
  navigation?: React.ComponentType;
  recordActions?: React.ComponentType<{ record: import('./types').DocumentRecord }>;
}

export type Surface = {
  key: string;
  app?: string;
  definition?: BusinessWorkspace;
  document?: { app: string; name: string; label: string };
};

export function initializeSurface(dock: DockviewApi, surface: Surface) {
  const { definition, document } = surface;
  if (definition) {
    const opened = definition.panels?.filter(panel => !panel.initiallyClosed) ?? [];
    for (const panel of opened) {
      const key = panelKey(definition.id, panel.id);
      const placement = panel.placement;
      const anchor = placement && dock.getPanel(panelKey(definition.id, placement.relativeTo));
      const tight = window.innerWidth <= 768 || (dock.width > 0 && dock.width < 730) || (!definition.desktopSplit && dock.height > 0 && dock.height < 620);
      const direction = tight ? 'within' : placement?.direction ?? 'within';
      const horizontal = direction === 'left' || direction === 'right';
      const created=dock.addPanel({
        id: key, component: key, title: panel.title, inactive: dock.panels.length > 0 && !panel.initiallyActive,
        position: anchor ? { referencePanel: anchor, direction } : undefined,
        minimumHeight:panel.minimumHeight,
        initialWidth: horizontal ? placement?.size : undefined,
        initialHeight: direction === 'above' || direction === 'below' ? placement?.size : undefined,
      });
      if(!tight&&panel.tabEdge)created.group.api.setHeaderPosition(panel.tabEdge);
    }
    if (opened.length) return;
  }
  if (document) {
    const { app, name, label } = document;
    dock.addPanel({ id: panelIdForDocType(app, name), title: label, component: 'doctype', params: { app, name } });
  } else {
    dock.addPanel({ id: 'overview', title: definition?.title || (surface.app ? 'Tổng quan' : 'Trang chủ'), component: 'overview' });
  }
}

interface Props {
  appHome?: React.FunctionComponent;
  surface: Surface;
  user: string;
  visible: boolean;
  home: boolean;
  framework?: boolean;
  businessDocuments?: boolean;
  dark: boolean;
  components: Record<string, React.FunctionComponent<IDockviewPanelProps<any>>>;
  onFocus: (key: string, api: DockviewApi) => void;
}

/** Only this content region is retained when switching workspaces. The shell stays mounted once. */
function WorkspaceDock({ appHome, surface, user, visible, home, framework, businessDocuments, dark, components, onFocus }: Props) {
  const [api, setApi] = useState<DockviewApi>();
  const context = useWorkbench();
  const { storefront } = useWorkHome();
  const exposed = visible && !storefront;
  const { definition, app, key } = surface;
  const siblings=React.useContext(PanelDirectory);
  const host=React.useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!api||!definition?.canvasPanel)return;
    const canvas=panelKey(definition.id,definition.canvasPanel);
    // Dockview distributes the entire row evenly on removal. Snapshot the user's
    // splitters before the mutation, then put only the side groups back in place.
    const snapshot=()=>{
      const center=api.getPanel(canvas)?.group;
      if(!center||center.api.location.type!=='grid'||api.hasMaximizedGroup())return [];
      const box=center.element.getBoundingClientRect();
      if(!box.width||!box.height)return [];
      return api.groups.flatMap(group=>{
        if(group===center||group.api.location.type!=='grid')return [];
        const r=group.element.getBoundingClientRect();
        const side=r.right<=box.left||r.left>=box.right;
        const below=r.top>=box.bottom || (side&&r.top>box.top&&r.bottom>=box.bottom);
        return [{group,left:r.right<=box.left,width:side?group.api.width:0,
          height:r.bottom<=box.top||below?group.api.height:0}];
      });
    };
    function restore(keep:ReturnType<typeof snapshot>,widthChanged=true,heightChanged=true){
      // On a narrower desktop a right pane at its maximum may no longer fit.
      // Size it first so Dockview can trim it when the left tree is restored.
      const ordered=widthChanged?[...keep].sort((a,b)=>Number(a.left)-Number(b.left)):keep;
      for(const {group,width,height} of ordered){
        if(!api!.groups.includes(group)||group.api.location.type!=='grid')continue;
        if(widthChanged&&width&&group.api.width!==width)group.api.setSize({width});
        if(heightChanged&&height&&group.api.height!==height)group.api.setSize({height});
      }
    }
    let before:ReturnType<typeof snapshot>=[];
    const start=api.onWillMutateLayout(({kind})=>{
      before=kind==='remove'||kind==='float'||kind==='popout'?snapshot():[];
    });
    const end=api.onDidMutateLayout(()=>{
      const keep=before;
      before=[];
      if(!keep.length||!api.getPanel(canvas)||!keep.some(({group})=>!api.groups.includes(group)||group.api.location.type!=='grid'))return;
      restore(keep);
    });
    // A shell rail opening/closing changes the container, not the user's splitter choices.
    let width=api.width,height=api.height,edges=snapshot();
    const sync=()=>{
      if(!api.width||!api.height||api.hasMaximizedGroup())return;
      const dx=width!==api.width,dy=height!==api.height;
      width=api.width;height=api.height;
      if(dx||dy)restore(edges,dx,dy);
      edges=snapshot();
    };
    const layout=api.onDidLayoutChange(sync);
    const changed=api.onDidMutateLayout(sync);
    // Dockview applies its own ResizeObserver notification in the next frame.
    let frame=0;
    const observer=new ResizeObserver(()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(sync);
    });
    if(host.current)observer.observe(host.current);
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();start.dispose();end.dispose();layout.dispose();changed.dispose()};
  },[api,definition]);
  useLayoutEffect(()=>{
    if(!api||!app||definition)return;
    siblings.set(key,{app,api});
    return ()=>{siblings.delete(key);};
  },[api,app,key,definition,siblings]);
  const Toolbar = definition?.toolbar;
  const Provider = definition?.provider ?? React.Fragment;
  const Selection = framework ? React.Fragment : SelectionProvider;
  const registry = useMemo(() => {
    const map: Props['components'] = { ...components, overview: appHome && !definition ? appHome : app || definition ? AppHome : components.overview ?? HomePanel };
    // Accept old layouts long enough to retire their utility panes on restore.
    if (framework) for (const key of ['work-recent','work-detail']) map[key] = () => null;
    if (definition) for (const panel of definition.panels ?? []) map[panelKey(definition.id, panel.id)] = panel.component;
    return map;
  }, [components, definition, app, framework,appHome]);

  useLayoutEffect(() => {
    if (!api || !visible) return;
    const sync = () => onFocus(key, api);
    sync();
    const subscription = api.onDidActivePanelChange(sync);
    return () => subscription.dispose();
  }, [api, key, visible, onFocus]);

  useLayoutEffect(()=>{
    if (!api) return;
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => reconcileDetails(api));
    };
    sync();
    const sub = api.onDidLayoutChange(sync);
    return () => { sub.dispose(); cancelAnimationFrame(frame); };
  }, [api]);

  // Business documents own their in-panel navigation. Hide the Dockview strip
  // through its API so the grid also reclaims its height.
  useLayoutEffect(()=>{
    if(!api)return;
    const sync=()=>{
      for(const group of api.groups){
        const panel=group.activePanel;
        const documentPanel=panel?.view.contentComponent==='doctype';
        // These panels are all reachable from the same sidebar, including in embedded apps.
        const tool=definition?.panels?.some(item=>panel?.id===panelKey(definition.id,item.id));
        const hideSingle=group.panels.length===1 && definition?.panels?.some(item=>item.hideSingleTab&&panel?.id===panelKey(definition.id,item.id));
        const hide=!!hideSingle || !!businessDocuments && (documentPanel || !!tool || !!panel?.params?.detailFor ||
          panel?.id==='overview' || panel?.id==='reports');
        if(group.header.hidden!==hide)group.header.hidden=hide;
      }
    };
    sync();
    const subs=[api.onDidActivePanelChange(sync),api.onDidLayoutChange(sync)];
    return ()=>subs.forEach(s=>s.dispose());
  },[api,definition,businessDocuments]);

  useEffect(() => {
    if (!api) return;
    let timer: number | undefined;
    const flush=()=>{
      window.clearTimeout(timer);
      if (definition?.canvasPanel && api.hasMaximizedGroup()) return;
      if (api.panels.length) savePersistedLayout(key,user,api.toJSON());
      else clearPersistedLayout(key,user);
    };
    const beforeMax=definition?.canvasPanel?api.onWillMutateLayout(({kind})=>{if(kind==='maximize')flush()}):undefined;
    const subscription=api.onDidLayoutChange(()=>{
      window.clearTimeout(timer);
      timer=window.setTimeout(flush,150);
    });
    const beforeUnload=(event:BeforeUnloadEvent)=>{
      if(!hasDocumentDrafts(api))return;
      event.preventDefault();
      event.returnValue=true;
    };
    window.addEventListener('beforeunload',beforeUnload);
    window.addEventListener('pagehide',flush);
    return ()=>{window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('pagehide',flush);window.clearTimeout(timer);subscription.dispose();beforeMax?.dispose();};
  }, [api, key, user, definition]);

  return <div ref={host} hidden={!visible} inert={!exposed} data-covered={storefront || undefined} className="ovf-surface" data-workspace={key}>
    <WorkbenchContext.Provider value={{ ...context, workspaceApp: app, workspace: definition, workspaceActive: exposed,
      businessDocuments: !!businessDocuments }}>
      <SurfaceVisibility visible={exposed}><Provider><Selection>
        {Toolbar && <div role="toolbar" aria-label={definition.title} className="ovf-workspace-tools"><Toolbar /></div>}
        <DockviewReact className="ovf-dockview" theme={dark ? themeDark : themeLight}
          components={registry} defaultTabComponent={WorkbenchTab}
          proportionalLayout={definition?.canvasPanel?false:undefined}
          keyboardNavigation getTabContextMenuItems={() => ['maximize', 'separator', 'close', 'closeOthers', 'closeRight', 'closeAll']}
          onReady={({ api: dock }) => {
            const known = new Set(Object.keys(registry));
            const saved = loadPersistedLayout(key, user, known);
            if (saved) {
              try { dock.fromJSON(saved); }
              catch { clearPersistedLayout(key, user); dock.clear(); }
            }
            // Migrate obsolete utility tabs without resetting document positions.
            if (saved && framework) {
              dock.getPanel('work-recent')?.api.close();
              dock.getPanel('work-detail')?.api.close();
              dock.getPanel('cloud')?.api.close();
              dock.getPanel('assistant')?.api.close();
            }
            if (saved && businessDocuments) {
              for (const panel of [...dock.panels]) {
                if (panel.params?.transient && panel.id.startsWith('detail:')) panel.api.close();
              }
              // Restore a previously standalone record beside its list.
              const record = dock.activePanel;
              if (record?.id.startsWith('record:') && !record.params?.detailFor) {
                const {app: appId, name, recordId} = record.params ?? {};
                const doc = appId && name && context.metadata.getDocType(appId, name);
                if (doc && !doc.is_child && recordId && record.id === ['record', appId, name, recordId].join(':')) {
                  const id = panelIdForDocType(appId, name);
                  const list = dock.getPanel(id) ?? dock.addPanel({
                    id, component: 'doctype', title: doc.label, params: {app: appId, name},
                    position: {referencePanel: record.id, direction: 'within'},
                  });
                  showDetail(dock, list.api, doc, {id: recordId});
                }
              }
            }
            if (!dock.panels.length) initializeSurface(dock, surface);
            const overview = dock.getPanel('overview');
            if (home && overview) overview.api.setTitle('Việc của tôi');
            if (app && !definition && overview?.title === 'Nghiệp vụ') overview.api.setTitle('Tổng quan');
            setApi(dock);
          }} />
      </Selection></Provider></SurfaceVisibility>
    </WorkbenchContext.Provider>
  </div>;
}

export function WorkspaceStack({ surface, visible, home, ...props }: Props) {
  const [opened, setOpened] = useState<Surface[]>([]);
  const surfaces = !visible || opened.some(row => row.key === surface.key) ? opened : [...opened, surface];
  useLayoutEffect(() => {
    if (visible) setOpened(rows => rows.some(row => row.key === surface.key) ? rows : [...rows, surface]);
  }, [surface, visible]);
  const directory=React.useRef(new Map<string,{app:string;api:DockviewApi}>());
  return <PanelDirectory.Provider value={directory.current}>{surfaces.map(row =>
    <WorkspaceDock {...props} key={row.key} surface={row} home={home && row.key === surface.key}
      visible={visible && row.key === surface.key} />
  )}</PanelDirectory.Provider>;
}
