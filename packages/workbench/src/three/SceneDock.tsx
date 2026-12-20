import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  DockviewReact,
  type DockviewApi,
  type IDockviewPanelProps,
  type IDockviewPanelHeaderProps,
} from 'dockview-react';
import { ToolIcon } from '../gis/ToolIcon';
import { loadPersistedLayout, savePersistedLayout, clearPersistedLayout } from '../layout';
const slots = createContext<{ layers: ReactNode; target: HTMLElement } | null>(null);
function Panel({ api }: IDockviewPanelProps) {
  const { layers, target } = useContext(slots)!;
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!holder.current) return;
    holder.current.append(target);
    return () => target.remove();
  }, [target]);
  return api.id === 'layers' ? layers : <div className="ov3holder" ref={holder} />;
}
function Tab({ api }: IDockviewPanelHeaderProps) {
  const side = api.id === 'layers';
  return (
    <div className="ovf-dock-tab fly-tab">
      <ToolIcon name={side ? 'list' : 'model'} />
      <span>{side ? 'Lớp dữ liệu' : 'Mô hình 3D'}</span>
      {side && (
        <button
          aria-label="Đóng lớp dữ liệu"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            api.close();
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}
const registry = { layers: Panel, scene: Panel };
const key = 'scene-1';
function addLayers(dock: DockviewApi) {
  const narrow = matchMedia('(max-width: 650px)').matches;
  dock.addPanel({
    id: 'layers',
    component: 'layers',
    title: 'Lớp dữ liệu',
    renderer: 'always',
    initialWidth: 266,
    initialHeight: 155,
    minimumWidth: 160,
    minimumHeight: 85,
    position: { referencePanel: 'scene', direction: narrow ? 'below' : 'left' },
  });
}
function build(dock: DockviewApi) {
  dock.clear();
  dock.addPanel({
    id: 'scene',
    component: 'scene',
    title: 'Mô hình 3D',
    renderer: 'always',
    minimumWidth: 140,
    minimumHeight: 100,
  });
  addLayers(dock);
  dock.getPanel('scene')?.api.setActive();
}
export function useSceneDock(owner: string) {
  const [target] = useState(() => document.createElement('div'));
  const [api, setApi] = useState<DockviewApi>();
  const [shown, show] = useState(true);
  const [media] = useState(() => matchMedia('(max-width: 650px)'));
  const fresh = useRef(false);
  function fit(dock: DockviewApi) {
    if (!fresh.current || dock.width < 580 || media.matches) return;
    fresh.current = false;
    dock.getPanel('layers')?.api.setSize({ width: 266 });
  }
  const [layout, selectLayout] = useState(() => key + (media.matches ? '-small' : ''));
  useEffect(() => {
    function resize() {
      setApi(undefined);
      selectLayout(key + (media.matches ? '-small' : ''));
    }
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  function restore(dock: DockviewApi, layout: string) {
    dock.clear();
    const saved = loadPersistedLayout(layout, owner, new Set(Object.keys(registry)));
    if (
      saved?.panels.scene &&
      !saved.floatingGroups?.length &&
      !saved.popoutGroups?.length &&
      Object.entries(saved.panels).every(([id, p]) => p.id === id && p.contentComponent === id)
    ) {
      try {
        dock.fromJSON(saved);
      } catch {
        dock.clear();
      }
    }
    fresh.current = !dock.getPanel('scene') && !media.matches;
    if (!dock.getPanel('scene')) build(dock);
    fit(dock);
  }
  function ready({ api: dock }: { api: DockviewApi }) {
    restore(dock, layout);
    setApi(dock);
  }
  useEffect(() => {
    if (!api) return;
    let timer: number;
    function save() {
      if (api?.width && api.height && api.getPanel('scene')) savePersistedLayout(layout, owner, api.toJSON());
    }
    const update = () => {
      fit(api);
      show(!!api.getPanel('layers'));
      clearTimeout(timer);
      timer = window.setTimeout(save, 180);
    };
    const subs = [api.onDidLayoutChange(update), api.onDidRemovePanel(update), api.onDidAddPanel(update)];
    update();
    window.addEventListener('pagehide', save);
    return () => {
      subs.forEach((s) => s.dispose());
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [api, layout, owner]);
  return {
    target,
    layout,
    ready,
    shown,
    toggle: () => {
      if (!api) return;
      const l = api.getPanel('layers');
      if (l) l.api.close();
      else addLayers(api);
    },
    reset: () => {
      if (api) {
        clearPersistedLayout(layout, owner);
        build(api);
        fresh.current = !media.matches;
        fit(api);
      }
    },
    focus: () => api?.getPanel('scene')?.api.setActive(),
  };
}
export function SceneDock({ dock, layers }: { dock: ReturnType<typeof useSceneDock>; layers: ReactNode }) {
  return (
    <slots.Provider value={{ layers, target: dock.target }}>
      <div className="fly-space">
        <DockviewReact
          key={dock.layout}
          className="ovf-dockview"
          onReady={dock.ready}
          components={registry}
          disableFloatingGroups
          defaultTabComponent={Tab}
        />
      </div>
    </slots.Provider>
  );
}
