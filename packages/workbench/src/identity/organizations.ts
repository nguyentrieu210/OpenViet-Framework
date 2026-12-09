import type { PrincipalInfo } from '../types';

export interface OrganizationSummary {
  tenant_id: string;
  name: string;
  user_id: string;
  status: 'active' | 'suspended' | 'revoked';
  roles: string[];
  user_type: 'system' | 'website';
  can_access_workbench: boolean;
}
export interface IdentityProfile {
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

export async function organizationRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...init.headers },
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => ({})) as { message?: string };
  if (!response.ok) {
    if (response.status === 401) throw new Error('Phiên xác thực đã hết hạn. Vui lòng đăng nhập lại.');
    if (response.status === 403) throw new Error('Bạn chưa có quyền thực hiện thao tác này. Lời mời cần đúng tài khoản và email đã xác minh.');
    if (response.status === 404) throw new Error('Không tìm thấy lời mời hoặc thành viên. Hãy kiểm tra lại thông tin.');
    throw new Error(body.message || 'Không thực hiện được thao tác. Vui lòng thử lại.');
  }
  return body as T;
}

const INVITATION_KEY = 'ovf:pending-invitation';
export function rememberInvitation(): string {
  let token = '';
  if (window.location.pathname === '/invite') {
    token = new URLSearchParams(window.location.hash.slice(1)).get('token') || '';
    if (token) {
      if (/^ovf_invite_[0-9a-f]{64}$/i.test(token)) {
        try { window.sessionStorage.setItem(INVITATION_KEY, token); } catch { /* The current page may still accept it. */ }
      }
      // Fragment credentials never go to the web server or OIDC return URI.
      window.history.replaceState({}, '', '/invite');
    }
  }
  if (!token) { try { token = window.sessionStorage.getItem(INVITATION_KEY) || ''; } catch { /* No stored invitation. */ } }
  return /^ovf_invite_[0-9a-f]{64}$/i.test(token) ? token : '';
}
export function clearInvitation(): void {
  try { window.sessionStorage.removeItem(INVITATION_KEY); } catch { /* Nothing persisted. */ }
}
