import { Button } from '@arco-design/web-react';
import { canCreate, useDocumentCreation, useWorkbench, type DocumentRecord } from '@openviet-framework/workbench';
import { get } from './inventory';
import { checkSource, relatedActions, sourceKey } from './relatedActionRules';
import './orderFlow.css';

export function RelatedActions({ record }: { record: DocumentRecord }) {
  const { authToken, workspaceActive, metadata, principal, permissions, moduleSettings, openDocument } = useWorkbench();
  const create = useDocumentCreation();
  if (!workspaceActive || !create) return null;
  const buttons = relatedActions(record).map(({ target, title, values, locked }) => {
    const [app, kind] = target.split('.');
    if (app === 'hrm' && moduleSettings && !moduleSettings.enabled.includes('attendance')) return null;
    const doc = metadata.getDocType(app, kind);
    if (!doc || !canCreate(doc, principal, permissions)) return null;
    function start() {
      if (!doc || !create) return;
      create(doc, saved => openDocument?.(saved.app, saved.doctype, saved.id), {
        key: sourceKey(record, target), title, values, locked,
        async validate(_, signal) {
          const path = '/api/docs/' + record.app + '/' + record.doctype + '/' + encodeURIComponent(record.id);
          checkSource(record, await get(path, authToken, signal));
        },
      });
    }
    return <Button key={target} type="primary" size="small" onClick={start}>{title}</Button>;
  }).filter(Boolean);
  return buttons.length ? <div className="erp-movement-links">{buttons}</div> : null;
}
