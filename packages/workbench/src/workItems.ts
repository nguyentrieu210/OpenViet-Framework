import type { DocumentRecord } from './types';

export interface WorkItem extends Pick<DocumentRecord, 'app' | 'doctype' | 'created_at' | 'created_by' | 'status'> {
  id: string;
  document_id: string;
  doc_no: string | null;
  body: string;
  assignee_user_id: string;
  workflow_state: string | null;
  due_date: string | null;
}

export function workStatus(item: WorkItem) {
  return item.status === 'submitted' ? 'Đã ghi sổ' : item.status === 'cancelled' ? 'Đã hủy' :
    item.workflow_state || 'Bản nháp';
}

export async function request<T>(path: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
