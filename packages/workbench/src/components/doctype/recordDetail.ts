import type {DockviewApi, DockviewPanelApi} from 'dockview-react';
import type {DocumentRecord, RegisteredDocType} from '../../types';

// Only the source and record IDs belong to the persisted layout. Live data,
// callbacks and in-memory drafts belong to this particular signed-in dock.
export const panelEvents = new WeakMap<object, {
  refresh: () => void;
  focusSearch: () => void;
  changed: () => void;
  syncRecord: (row: DocumentRecord) => void;
  writing: boolean;
}>();

export function detailOf(dock: DockviewApi, source: string) {
  return dock.panels.find(p => p.params?.detailFor === source);
}

const detailWidth = (width: number) => Math.min(540, Math.max(320, Math.round(width * .39)));

export function showDetail(dock: DockviewApi, source: DockviewPanelApi, doc: RegisteredDocType, row: Pick<DocumentRecord, 'id'>) {
  return openDetail(dock,source,['record',doc.app,doc.name,row.id].join(':'),'doctype',doc.label,
    {app:doc.app,name:doc.name,recordId:row.id});
}

// A custom list owns its selection in memory. Never put row data in the layout.
export function showToolDetail(dock: DockviewApi, source: DockviewPanelApi) {
  const panel = dock.getPanel(source.id);
  if (!panel || panel.params?.detailFor) return false;
  return openDetail(dock,source,'detail:'+source.id,panel.view.contentComponent,'Chi tiết',{transient:true});
}

function openDetail(dock:DockviewApi,source:DockviewPanelApi,id:string,component:string,title:string,params:Record<string,unknown>) {
  const existing = dock.getPanel(id);
  const prior = detailOf(dock, source.id);
  if (prior && prior !== existing && panelEvents.get(prior.api)?.writing) return true;
  if (source.isMaximized()) source.exitMaximized();
  const width = source.width || dock.width;
  if (existing) {
    // A standalone record (including a restored one) may still share the list's
    // group. Activating it there would hide the entire list. Move the live
    // panel, keeping its draft, and link it to this source before activation.
    if (existing.params?.detailFor !== source.id)
      existing.api.updateParameters({...existing.params, detailFor: source.id});
    if (prior && prior !== existing && prior.group !== source.group) {
      existing.api.moveTo({group: prior.group, position: 'center'});
    } else if (existing.group === source.group) {
      existing.api.moveTo({group: source.group, position: 'right'});
      existing.api.setSize({width: detailWidth(width)});
    }
    source.setActive();
    existing.api.setActive();
    if (prior && prior !== existing) prior.api.close();
    return true;
  }
  if (component==='doctype' && !prior && dock.width > 0 && dock.width < 600) return false;
  dock.addPanel({
    id, title, component, params: {...params,detailFor:source.id},
    position: prior ? {referencePanel: prior.id, direction: 'within'} :
      {referencePanel: source.id, direction: 'right'},
    initialWidth: prior ? undefined : detailWidth(width),
  });
  prior?.api.close();
  return true;
}

// Switching modules should not leave an unrelated record beside the new list.
export function reconcileDetails(dock: DockviewApi) {
  for (const detail of dock.panels) {
    const owner = detail.params?.detailFor;
    if (typeof owner !== 'string') continue;
    const source = dock.getPanel(owner);
    if (!source) continue;
    if (source.group === detail.group) {
      if (detail.group.activePanel !== detail) detail.api.close();
    } else if (source.group.activePanel !== source) {
      detail.api.close();
    }
  }
}
