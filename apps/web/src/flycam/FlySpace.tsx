import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DockviewReact,
  type DockviewApi,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from 'dockview-react';
import { IconClose } from '@arco-design/web-react/icon';
import {
  clearPersistedLayout,
  loadPersistedLayout,
  savePersistedLayout,
  ToolIcon,
  type Glyph,
} from '@openviet-framework/workbench/gis/map';

// One Dockview, the same one the Framework and GIS use. Documents sit in the centre,
// panes dock left and below like a photogrammetry desktop.
export const panes = {
  workspace: ['Không gian làm việc', 'list'],
  reference: ['Tham chiếu', 'table'],
  photos: ['Ảnh', 'grid'],
  console: ['Báo cáo / Nhật ký', 'info'],
  export: ['Xuất sản phẩm', 'exportLayer'],
  photo: ['Ảnh chụp', 'identify'],
  model: ['Mô hình 3D', 'model'],
  ortho: ['Bình đồ', 'layer'],
  dem: ['Bề mặt', 'style'],
} satisfies Record<string, [string, Glyph]>;
export type Pane = keyof typeof panes;
export const documents: Pane[] = ['photo', 'model', 'ortho', 'dem'];
const left: Pane[] = ['workspace', 'reference'];
const logs: Pane[] = ['console', 'export'];
const known = new Set(Object.keys(panes));
const LAYOUT = 'flycam-1';

type Slots = Partial<Record<Pane, ReactNode>> & { titles?: Partial<Record<Pane, string>> };
const views = createContext<Slots>({});

function Panel({ api }: IDockviewPanelProps) {
  const slots = useContext(views);
  return (
    <div className="fly-slot" data-pane={api.id}>
      {slots[api.id as Pane]}
    </div>
  );
}
function Tab({ api }: IDockviewPanelHeaderProps) {
  const id = api.id as Pane;
  const name = useContext(views).titles?.[id] ?? panes[id][0];
  return (
    <div className="ovf-dock-tab fly-tab" title={name}>
      <ToolIcon name={panes[id][1]} />
      <span>{name}</span>
      <button
        type="button"
        aria-label={'Đóng ' + name}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          api.close();
        }}
      >
        <IconClose />
      </button>
    </div>
  );
}
const registry = Object.fromEntries(Object.keys(panes).map((id) => [id, Panel]));
// Screen-reader layout announcements in Vietnamese; Dockview ships English only.
const messages = { panelOpened: (t: string) => 'Đã mở ' + t, panelClosed: (t: string) => 'Đã đóng ' + t };

type Direction = 'within' | 'left' | 'right' | 'below' | 'above';
function show(api: DockviewApi, id: Pane, inactive = false) {
  const old = api.getPanel(id);
  if (old) {
    if (!inactive) old.api.setActive();
    return;
  }
  const first = (ids: Pane[]) => ids.find((p) => api.getPanel(p));
  const family = [documents, left, ['photos'] as Pane[], logs].find((g) => g.includes(id))!;
  const docs = first(documents);
  // Each pane returns to its own dock area: documents centre, tree and reference left,
  // photos bottom, log and export bottom right.
  const near = (ref: Pane | undefined, direction: Direction) => (ref ? { referencePanel: ref, direction } : undefined);
  const position =
    near(first(family), 'within') ??
    (documents.includes(id)
      ? near(first(left), 'right') ?? near(first(['photos', ...logs]), 'above')
      : left.includes(id)
        ? near(docs, 'left')
        : id === 'photos'
          ? near(first(logs), 'left') ?? near(docs, 'below')
          : near(first(['photos']), 'right') ?? near(docs, 'below'));
  const bottom = !first(family) && !documents.includes(id) && !left.includes(id);
  api.addPanel({
    id,
    component: id,
    title: panes[id][0],
    renderer: 'always',
    inactive,
    position,
    initialWidth: first(family) ? undefined : left.includes(id) ? 360 : logs.includes(id) ? Math.round(api.width * 0.4) : undefined,
    initialHeight: bottom && position?.direction === 'below' ? 236 : undefined,
    minimumWidth: documents.includes(id) ? 320 : 220,
    minimumHeight: 120,
  });
}
function build(dock: DockviewApi) {
  dock.clear();
  show(dock, 'photo');
  show(dock, 'workspace');
  show(dock, 'reference', true);
  show(dock, 'photos');
  show(dock, 'console', true);
  dock.getPanel('photo')?.api.setActive();
}

export function useFlySpace(owner: string, products: Pane[]) {
  const [api, setApi] = useState<DockviewApi>();
  const [opened, setOpened] = useState<string[]>([]);
  const [active, setActive] = useState<string>();
  const fresh = useRef(false);
  function ready({ api: dock }: { api: DockviewApi }) {
    const saved = loadPersistedLayout(LAYOUT, owner, known);
    if (
      saved &&
      !saved.popoutGroups?.length &&
      !saved.floatingGroups?.length &&
      Object.entries(saved.panels).every(([key, p]) => key === p.id && p.contentComponent === key)
    ) {
      try {
        dock.fromJSON(saved);
      } catch {
        dock.clear();
      }
    }
    if (!dock.panels.length) {
      build(dock);
      fresh.current = true;
    }
    setApi(dock);
  }
  // Product documents exist only while their product does.
  const key = products.join();
  useEffect(() => {
    if (!api) return;
    for (const id of ['model', 'ortho', 'dem'] as Pane[]) {
      const panel = api.getPanel(id);
      if (!products.includes(id)) panel?.api.close();
      else if (!panel) show(api, id, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key]);
  useEffect(() => {
    if (!api) return;
    let timer: number | undefined;
    const persist = () => {
      if (api.width > 0 && api.height > 0 && api.panels.length) savePersistedLayout(LAYOUT, owner, api.toJSON());
    };
    const refresh = () => {
      const ids = api.panels.map((p) => p.id);
      setOpened((old) => (old.join() === ids.join() ? old : ids));
      setActive(documents.find((d) => api.getPanel(d)?.api.isVisible && api.getPanel(d)?.group === api.activeGroup) ?? documents.find((d) => api.getPanel(d)?.api.isVisible));
      window.clearTimeout(timer);
      timer = window.setTimeout(persist, 200);
    };
    // A hidden or animating host can report no size while the default layout is built.
    const fit = () => {
      if (!fresh.current || api.width < 600 || api.height < 300) return;
      fresh.current = false;
      api.getPanel('workspace')?.api.setSize({ width: Math.round(Math.min(420, Math.max(330, api.width * 0.24))) });
      api.getPanel('photos')?.api.setSize({ height: Math.round(Math.min(300, Math.max(210, api.height * 0.3))) });
      api.getPanel('console')?.api.setSize({ width: Math.round(api.width * 0.34) });
    };
    fit();
    refresh();
    const subs = [
      api.onDidLayoutChange(fit),
      api.onDidLayoutChange(refresh),
      api.onDidAddPanel(refresh),
      api.onDidRemovePanel(refresh),
      api.onDidActivePanelChange(refresh),
    ];
    window.addEventListener('pagehide', persist);
    return () => {
      subs.forEach((s) => s.dispose());
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persist);
    };
  }, [api, owner]);
  return {
    ready,
    active,
    has: (id: Pane) => opened.includes(id),
    open: (id: Pane) => api && show(api, id),
    toggle: (id: Pane) => (api?.getPanel(id) ? api.getPanel(id)!.api.close() : api && show(api, id)),
    reset: () => {
      if (!api) return;
      clearPersistedLayout(LAYOUT, owner);
      build(api);
      fresh.current = true;
      for (const id of products) show(api, id, true);
    },
  };
}
export type Space = ReturnType<typeof useFlySpace>;

export function FlySpace({ slots, space }: { slots: Slots; space: Space }) {
  return (
    <views.Provider value={slots}>
      <div className="fly-space">
        <DockviewReact
          className="ovf-dockview"
          onReady={space.ready}
          disableFloatingGroups
          components={registry}
          defaultTabComponent={Tab}
          messages={messages}
        />
      </div>
    </views.Provider>
  );
}
