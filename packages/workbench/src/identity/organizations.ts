import type { AccountAppearance } from './appearance';
import type { PrincipalInfo } from '../types';

export const DISPLAY_NAME_LIMIT = 200;
export function validNameLength(name: string) {
  return Array.from(name.trim()).length <= DISPLAY_NAME_LIMIT;
}

export interface OrganizationSummary {
  tenant_id: string;
  name: string;
  user_id: string;
  display_name?: string | null;
  status: 'active' | 'suspended' | 'revoked';
  roles: string[];
  user_type: 'system' | 'website';
  can_access_workbench: boolean;
}
export interface AccountAvatar { revision: number; jpeg: string | null }
export interface AccountName { revision: number; display_name: string }
export interface IdentityProfile {
  appearance?: AccountAppearance | null;
  account_name?: AccountName | null;
  avatar?: AccountAvatar;
  issuer: string;
  subject: string;
  email?: string | null;
  email_verified: boolean;
  display_name?: string | null;
  expires_at: string;
  organizations: OrganizationSummary[];
}
export interface OrganizationSessionResult {
  token: string;
  expires_at: string;
  organization: OrganizationSummary;
  principal: PrincipalInfo;
}
export interface OrganizationInvitation {
  id: string;
  tenant_id: string;
  recipient_email?: string | null;
  recipient_subject?: string | null;
  display_name?: string | null;
  roles: string[];
  user_type: 'system' | 'website';
  status: 'pending' | 'accepted' | 'revoked';
  expires_at: string;
  created_at: string;
}

export class ProfileConflict extends Error {}
class UnconfirmedProfileWrite extends Error {}

// Only these revision-checked writes are safe to replay. Keep the identical
// serialized body (including JPEG bytes) so a committed retry is a no-op.
export async function saveProfile<T extends AccountName | AccountAvatar | AccountAppearance>(
  token: string, path: '/api/identity/appearance' | '/api/identity/name' | '/api/identity/avatar' | `/api/identity/avatar?revision=${number}`,
  init: RequestInit & {body: string | Blob; method:'POST' | 'PUT'},
): Promise<T> {
  const send = () => organizationRequest<T>(token, path, {...init, signal: AbortSignal.timeout(20000)});
  try {
    return await send();
  } catch (reason) {
    if (!(reason instanceof TypeError || reason instanceof UnconfirmedProfileWrite ||
      (reason instanceof DOMException && reason.name === 'TimeoutError'))) throw reason;
  }
  try {
    return await send();
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === 'TimeoutError') {
      throw new Error('Máy chủ chưa xác nhận thay đổi. Hãy thử lưu lại.');
    }
    throw reason;
  }
}

export async function organizationRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...init.headers },
  });
  if (response.status === 204 && !path.startsWith('/api/identity/')) return undefined as T;
  const body = await response.json().catch(() => null) as { message?: string } | null;
  if (path.startsWith('/api/identity/')) {
    const appearance = path === '/api/identity/appearance';
    const photo = path.startsWith('/api/identity/avatar');
    if (response.status === 401) throw new Error('Phiên đã hết hạn. Hãy đăng nhập lại.');
    if (response.status === 409) throw new ProfileConflict('Hồ sơ đã thay đổi. Hãy kiểm tra lại trước khi lưu.');
    if (response.status === 413) throw new Error('Ảnh quá lớn để lưu. Hãy chọn ảnh khác. (413)');
    if (response.status === 429) throw new Error('Đã lưu quá nhiều lần. Vui lòng thử lại sau một phút. (429)');
    const valid = body && typeof body === 'object' && 'revision' in body && Number.isSafeInteger(body.revision)
      && (appearance ? 'theme' in body && 'palette' in body && typeof body.theme === 'string' && typeof body.palette === 'string'
        : photo ? 'jpeg' in body && (body.jpeg === null || typeof body.jpeg === 'string')
        : 'display_name' in body && typeof body.display_name === 'string');
    if (!response.ok || !valid) {
      if (response.status === 400 && body?.message) throw new Error(body.message);
      const message = `Chưa xác nhận được thay đổi ${appearance ? 'giao diện' : photo ? 'ảnh đại diện' : 'tên hiển thị'} (HTTP ${response.status}). Hãy thử lại.`;
      if (response.ok || response.status >= 500) throw new UnconfirmedProfileWrite(message);
      throw new Error(message);
    }
  }
  if (!response.ok) {
    if (response.status === 401) throw new Error('Phiên xác thực đã hết hạn. Vui lòng đăng nhập lại.');
    if (response.status === 403) throw new Error(path === '/api/invitations/accept'
      ? 'Kiểm tra lại tài khoản được mời và trạng thái xác minh email.'
      : 'Bạn không có quyền thực hiện thao tác này trong tổ chức hiện tại.');
    if (response.status === 409) throw new Error('Dữ liệu đã thay đổi hoặc đã tồn tại. Hãy làm mới trước khi thử lại.');
    if (response.status === 404) throw new Error('Không tìm thấy lời mời hoặc thành viên. Hãy kiểm tra lại thông tin.');
    throw new Error(body?.message || 'Không thực hiện được thao tác. Vui lòng thử lại.');
  }
  return body as T;
}

const invitationPattern = /^ovf_invite_[0-9a-f]{64}$/i;
export function parseInvitation(input: string): string {
  const value = input.trim();
  if (invitationPattern.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.origin !== location.origin || url.pathname !== '/invite' || url.username || url.password || url.search) return '';
    const tokens = new URLSearchParams(url.hash.slice(1)).getAll('token');
    return tokens.length === 1 && invitationPattern.test(tokens[0]) ? tokens[0] : '';
  } catch { return ''; }
}

const INVITATION_KEY = 'ovf:pending-invitation';
export function rememberInvitation(): string {
  let token = '';
  if (window.location.pathname === '/invite') {
    token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
    if (token) {
      if (invitationPattern.test(token)) {
        try { window.sessionStorage.setItem(INVITATION_KEY, token); } catch { /* The current page may still accept it. */ }
      }
      // Fragment credentials never go to the web server or OIDC return URI.
      window.history.replaceState({}, '', '/invite');
    }
  }
  if (!token) { try { token = window.sessionStorage.getItem(INVITATION_KEY) || ''; } catch { /* No stored invitation. */ } }
  return invitationPattern.test(token) ? token : '';
}
export function clearInvitation(): void {
  try { window.sessionStorage.removeItem(INVITATION_KEY); } catch { /* Nothing persisted. */ }
}
