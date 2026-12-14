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

export function showDetail(dock: DockviewApi, source: DockviewPanelApi, doc: RegisteredDocType, row: DocumentRecord) {
  const id = ['record', doc.app, doc.name, row.id].join(':');
  const existing = dock.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return true;
  }
  const prior = detailOf(dock, source.id);
  if (!prior && source.width < 780) return false;
  if (prior && panelEvents.get(prior.api)?.writing) return true;
  dock.addPanel({
    id, title: doc.label, component: 'doctype',
    params: {app: doc.app, name: doc.name, recordId: row.id, detailFor: source.id},
    position: prior ? {referencePanel: prior.id, direction: 'within'} :
      {referencePanel: source.id, direction: 'right'},
    initialWidth: prior ? undefined : Math.min(540, Math.max(360, Math.round(source.width * .39))),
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
