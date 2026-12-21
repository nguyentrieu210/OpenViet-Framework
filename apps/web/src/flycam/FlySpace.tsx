import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DockviewReact,
  type DockviewApi,
  type IDockviewPanelProps,
} from 'dockview-react';
import type { Glyph } from '@openviet-framework/workbench/gis/map';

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
const bottom: Pane[] = ['photos', 'console', 'export'];
type Slots = Partial<Record<Pane, ReactNode>>;
const views = createContext<Slots>({});

function Panel({ api }: IDockviewPanelProps) {
  const slots = useContext(views);
  return (
    <div className="fly-slot" data-pane={api.id} role="region" aria-label={panes[api.id as Pane][0]}>
      {slots[api.id as Pane]}
    </div>
  );
}
const registry = Object.fromEntries(Object.keys(panes).map((id) => [id, Panel]));
// Screen-reader layout announcements in Vietnamese; Dockview ships English only.
const messages = { panelOpened: (t: string) => 'Đã mở ' + t, panelClosed: (t: string) => 'Đã đóng ' + t };

// The three permanent panels anchor their groups. Secondary views share their space.
function show(api: DockviewApi, id: Pane, inactive = false) {
  const old = api.getPanel(id);
  if (old) {
    if (!inactive) old.api.setActive();
    return;
  }
  const anchor = left.includes(id) ? 'workspace' : bottom.includes(id) ? 'photos' : 'photo';
  const panel = api.addPanel({
    id,
    component: id,
    title: panes[id][0],
    renderer: 'always',
    inactive,
    position: id === 'photo' ? undefined
      : id === 'workspace' ? { referencePanel: 'photo', direction: 'left' }
      : id === 'photos' ? { referencePanel: 'photo', direction: 'below' }
      : { referencePanel: anchor, direction: 'within' },
    initialWidth: id === 'workspace' ? 310 : undefined,
    initialHeight: id === 'photos' ? 180 : undefined,
    minimumWidth: documents.includes(id) ? 320 : 220,
    minimumHeight: 100,
  });
  panel.group.header.hidden = true;
}
function build(dock: DockviewApi) {
  dock.clear();
  show(dock, 'photo');
  show(dock, 'workspace');
  show(dock, 'photos');
  dock.getPanel('photo')?.api.setActive();
}

export function useFlySpace(products: Pane[]) {
  const [api, setApi] = useState<DockviewApi>();
  const [opened, setOpened] = useState<string[]>([]);
  const [active, setActive] = useState<string>();
  const fresh = useRef(true);
  function ready({ api: dock }: { api: DockviewApi }) {
    build(dock);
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
    const refresh = () => {
      const ids = api.panels.filter((p) => p.api.isVisible).map((p) => p.id);
      setOpened((old) => (old.join() === ids.join() ? old : ids));
      setActive(documents.find((d) => ids.includes(d)));
    };
    // A hidden or animating host can report no size while the default layout is built.
    const fit = () => {
      if (!fresh.current || api.width < 600 || api.height < 300) return;
      fresh.current = false;
      api.getPanel('workspace')?.api.setSize({ width: Math.round(Math.min(360, Math.max(260, api.width * 0.22))) });
      api.getPanel('photos')?.api.setSize({ height: Math.round(Math.min(220, Math.max(140, api.height * 0.24))) });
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
    return () => subs.forEach((s) => s.dispose());
  }, [api]);
  return {
    ready,
    active,
    has: (id: Pane) => opened.includes(id),
    open: (id: Pane) => api && show(api, id),
    toggle: (id: Pane) => {
      if (!api) return;
      const fallback = left.includes(id) ? 'workspace' : 'photos';
      show(api, api.getPanel(id)?.api.isVisible ? fallback : id);
    },
    reset: () => {
      if (!api) return;
      for (const id of ['workspace', 'photos', 'photo'] as Pane[]) show(api, id);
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
          disableDnd
          locked
          messages={messages}
        />
      </div>
    </views.Provider>
  );
}
