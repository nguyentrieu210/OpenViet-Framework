import type { DocumentRecord } from './types';

export interface WorkItem extends Pick<DocumentRecord, 'app' | 'doctype' | 'created_at' | 'created_by' | 'status'> {
  id: string;
  document_id: string;
  doc_no: string | null;
  body: string;
  assignee_user_id: string;
  sender_name?: string | null;
  assignee_name?: string | null;
  workflow_state: string | null;
  due_date: string | null;
}

export function workParticipant(id: string, label: string | null | undefined, selfId?: string, ownName?: string) {
  const safe = (value?: string | null) => value?.trim() && !value.trim().startsWith('identity:') ? value.trim() : '';
  if (id === selfId) return safe(ownName) || safe(label) || 'Bạn';
  return safe(label) || 'Thành viên';
}

export function workStatus(item: WorkItem) {
  return item.status === 'submitted' ? 'Đã duyệt' : item.status === 'cancelled' ? 'Đã hủy' :
    item.workflow_state || 'Bản nháp';
}

export async function request<T>(path: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
