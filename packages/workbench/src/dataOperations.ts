import type { ReportQuery } from './reports';
export type DataOperationKind = 'import' | 'export' | 'report';
export interface DataOperationRequest {
  kind: DataOperationKind;
  app: string;
  doctype: string;
  query?: ReportQuery;
  file?: File;
  autoStart?: boolean;
  nonce?: string;
  ownerKey?: string;
}
let pending: DataOperationRequest | null = null;
export function pendingDataOperation(): DataOperationRequest | null { return pending; }
export function openDataOperations(request?: DataOperationRequest): void {
  if (request) pending = { ...request, query: request.query ? structuredClone(request.query) : undefined, nonce: crypto.randomUUID() };
  window.dispatchEvent(new CustomEvent('ovf:open-data-operations', { detail: pending }));
}
