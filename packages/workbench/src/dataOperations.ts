import type { ReportQuery } from './reports';
import type { PrincipalInfo } from './types';
export function operationOwner(principal: PrincipalInfo | null, documentScope?: string): string {
  return JSON.stringify([principal?.tenant_id, principal?.user_id, documentScope]);
}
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
export function pendingDataOperation(ownerKey: string): DataOperationRequest | null {
  return pending?.ownerKey === ownerKey ? pending : null;
}
// Several docks can outlive the active workspace. Only the first visible matching panel consumes a file.
export function claimDataOperation(ownerKey: string, nonce: string): boolean {
  if (pending?.ownerKey !== ownerKey || pending.nonce !== nonce) return false;
  pending = null;
  return true;
}
export function openDataOperations(request?: DataOperationRequest): void {
  pending = request ? { ...request, query: request.query ? structuredClone(request.query) : undefined, nonce: crypto.randomUUID() } : null;
  window.dispatchEvent(new CustomEvent('ovf:open-data-operations', { detail: pending }));
}
