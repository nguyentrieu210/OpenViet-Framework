import { Button } from '@arco-design/web-react';
import { canCreate, useDocumentCreation, useWorkbench, type DocumentRecord } from '@openviet-framework/workbench';
import { get } from './inventory';
import './orderFlow.css';

type Next = {
  title: string;
  target: string;
  values: Record<string, string>;
  locked: string[];
};

function actions(record: DocumentRecord): Next[] {
  const { app, doctype, doc_no, data, status } = record;
  if (status === 'cancelled') return [];
  const code = typeof data.code === 'string' ? data.code : '';
  const employee = typeof data.employee_code === 'string' ? data.employee_code : '';
  const today = new Date();
  const day = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  switch (app + '.' + doctype) {
    case 'erp_core.Employee':
      return employee && data.active !== false ? [
        { title: 'Chấm công', target: 'hrm.AttendanceLog', values: { employee, work_date: day }, locked: ['employee'] },
        { title: 'Lập đơn nghỉ', target: 'hrm.LeaveRequest', values: { employee }, locked: ['employee'] },
      ] : [];
    case 'purchasing.Supplier':
      return code ? [{ title: 'Lập đơn mua', target: 'purchasing.PurchaseOrder', values: { supplier: code }, locked: ['supplier'] }] : [];
    case 'crm.Customer':
      return code ? [
        { title: 'Tạo cơ hội', target: 'crm.Opportunity', values: { customer: code }, locked: ['customer'] },
        { title: 'Ghi liên hệ', target: 'crm.ContactLog', values: { customer: code, contact_date: day }, locked: ['customer'] },
      ] : [];
    case 'assets.FixedAsset':
      return code && data.status_asset !== 'Thanh lý' ? [
        { title: 'Lập bàn giao', target: 'assets.AssetTransfer', values: { asset: code, handover_date: day }, locked: ['asset'] },
      ] : [];
    case 'manufacturing.WorkOrder':
      return status === 'submitted' && doc_no ? [{
        title: 'Ghi sản lượng', target: 'manufacturing.ProductionReceipt',
        values: { work_order: doc_no, posting_date: day, reject_qty: '0' }, locked: ['work_order'],
      }] : [];
    case 'sales.Quotation': {
      const { customer, item, unit_price, quantity } = data;
      if (!doc_no || status !== 'submitted' || typeof customer !== 'string' || typeof item !== 'string'
        || typeof unit_price !== 'string' || typeof quantity !== 'string') return [];
      return [{ title: 'Lập đơn từ báo giá', target: 'sales.SalesOrder',
        values: { quotation: doc_no, customer, item, unit_price, quantity },
        locked: ['quotation', 'customer', 'item', 'unit_price'] }];
    }
    default: return [];
  }
}

export function RelatedActions({ record }: { record: DocumentRecord }) {
  const { authToken, workspaceActive, metadata, principal, permissions, moduleSettings, openDocument } = useWorkbench();
  const create = useDocumentCreation();
  if (!workspaceActive || !create) return null;
  const buttons = actions(record).map(({ target, title, values, locked }) => {
    const [app, kind] = target.split('.');
    if (app === 'hrm' && moduleSettings && !moduleSettings.enabled.includes('attendance')) return null;
    const doc = metadata.getDocType(app, kind);
    if (!doc || !canCreate(doc, principal, permissions)) return null;
    function start() {
      if (!doc || !create) return;
      create(doc, saved => openDocument?.(saved.app, saved.doctype, saved.id), {
        key: [record.tenant_id, record.id, record.version, target].join(':'), title, values, locked,
        async validate(_, signal) {
          const path = '/api/docs/' + record.app + '/' + record.doctype + '/' + encodeURIComponent(record.id);
          const fresh: DocumentRecord = await get(path, authToken, signal);
          if (fresh.id !== record.id || fresh.tenant_id !== record.tenant_id ||
              fresh.version !== record.version || fresh.status !== record.status)
            throw Error('Hồ sơ nguồn đã thay đổi. Hãy mở lại trước khi lưu.');
        },
      });
    }
    return <Button key={target} type="primary" size="small" onClick={start}>{title}</Button>;
  }).filter(Boolean);
  return buttons.length ? <div className="erp-movement-links">{buttons}</div> : null;
}
