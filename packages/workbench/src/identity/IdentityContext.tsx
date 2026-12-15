import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { detectTauriDefaultApiUrl, getApiBaseUrl, installApiBaseUrlInterceptor, setApiBaseUrl } from '../api';
import { clearOidcTransaction, completeOidcPkceCallback, renewInline, startOidcPkceLogin, type OidcSession } from '../oidc';
import type { AuthConfig, HealthInfo, PrincipalInfo } from '../types';
import { loginDestination, navigate, pendingDestination, safeIdentityUrl, safeReturnTo } from './navigation';
import { organizationRequest, rememberInvitation, type IdentityProfile, type OrganizationSessionResult } from './organizations';

const TOKEN_KEY = 'ovf:session:token';
const META_KEY = 'ovf:session:metadata';
export const UNAUTHORIZED_EVENT = 'ovf:unauthorized';

export type IdentityStatus = 'loading' | 'anonymous' | 'authenticated' | 'pending' | 'error';
interface SessionMetadata {
  apiBase: string;
  binding?: string;
  member?: { tenant_id: string; user_id: string };
  sourceToken?: string;
  expiresAt?: number;
  idToken?: string;
  issuer?: string;
  clientId?: string;
}

export interface IdentityContextValue {
  status: IdentityStatus;
  token: string;
  identityToken: string;
  adoptOrganizationSession: (session: OrganizationSessionResult) => Promise<void>;
  principal: PrincipalInfo | null;
  config: AuthConfig | null;
  health: HealthInfo | null;
  error: string;
  busy: boolean;
  serverUrl: string;
  canConfigureServer: boolean;
  configureServer: (next: string) => Promise<boolean>;
  signIn: (options?: { loginHint?: string; returnTo?: string; provider?: 'google' }) => Promise<void>;
  acceptLogin: (session: OidcSession, signal: AbortSignal) => Promise<void>;
  signOut: () => Promise<void>;
  applyDeveloperToken: (token: string) => Promise<boolean>;
  retry: () => void;
  clearError: () => void;
}

const IdentityContext = createContext<IdentityContextValue | null>(null);

function forgetSession(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
    window.sessionStorage.removeItem(META_KEY);
  } catch { /* A memory-only session can still be cleared. */ }
}

function readSession(): { token: string; metadata: SessionMetadata } {
  const empty = { token: '', metadata: { apiBase: getApiBaseUrl() } };
  try {
    const token = window.sessionStorage.getItem(TOKEN_KEY) || '';
    const raw = window.sessionStorage.getItem(META_KEY);
    const metadata = raw ? JSON.parse(raw) as SessionMetadata : empty.metadata;
    if (!metadata || metadata.apiBase !== getApiBaseUrl()) {
      forgetSession();
      return empty;
    }
    return { token, metadata };
  } catch {
    forgetSession();
    return empty;
  }
}

function saveSession(token: string, metadata: SessionMetadata): void {
  try {
    window.sessionStorage.setItem(TOKEN_KEY, token);
    window.sessionStorage.setItem(META_KEY, JSON.stringify(metadata));
  } catch { /* Already verified session remains usable in memory until the page closes. */ }
}

/** Decoding only schedules reauthentication; the API alone verifies and grants identity. */
function tokenExpiry(token: string, metadata: SessionMetadata): number | undefined {
  const expiries: number[] = [];
  if (typeof metadata.expiresAt === 'number' && Number.isFinite(metadata.expiresAt)) expiries.push(metadata.expiresAt);
  try {
    const payload = token.split('.')[1];
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(atob(normalized));
    if (typeof decoded.exp === 'number' && Number.isFinite(decoded.exp)) expiries.push(decoded.exp * 1000);
  } catch { /* Opaque access tokens are valid; expires_in and API verification handle them. */ }
  return expiries.length ? Math.min(...expiries) : undefined;
}

type Verification =
  | { status: 'authenticated'; principal: PrincipalInfo }
  | { status: 'pending'; message: string }
  | { status: 'anonymous'; message: string };

async function verifyToken(token: string, signal?: AbortSignal): Promise<Verification> {
  const response = await fetch('/api/auth/me', {
    signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token },
  });
  const body = await response.json().catch(() => ({})) as Partial<PrincipalInfo> & { error?: string };
  if (response.status === 403 && body.error === 'identity_access_pending') {
    return { status: 'pending', message: 'Tài khoản đã được xác thực và đang chờ cấp quyền vào không gian làm việc.' };
  }
  if (response.status === 401) {
    return { status: 'anonymous', message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' };
  }
  if (response.status === 403) {
    // One unavailable tenant does not erase a verified identity's other memberships.
    const identity = await fetch('/api/identity', { signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token } });
    if (identity.ok) {
      const profile = await identity.json() as { issuer?: string; subject?: string; organizations?: unknown };
      if (typeof profile.issuer === 'string' && typeof profile.subject === 'string' && Array.isArray(profile.organizations)) {
        return { status: 'pending', message: 'Quyền tại tổ chức hiện tại đã thay đổi. Hãy chọn một tổ chức còn quyền truy cập.' };
      }
    }
    return { status: 'anonymous', message: 'Tài khoản này chưa được phép truy cập. Vui lòng liên hệ quản trị viên.' };
  }
  if (!response.ok) throw new Error('Không kiểm tra được phiên đăng nhập. Vui lòng thử lại.');
  if (typeof body.user_id !== 'string' || typeof body.tenant_id !== 'string' ||
      !Array.isArray(body.roles) || !body.roles.every((role) => typeof role === 'string')) {
    throw new Error('Máy chủ trả về thông tin tài khoản không hợp lệ.');
  }
  return { status: 'authenticated', principal: body as PrincipalInfo };
}

/** A rejected tenant session never removes a separately verified source identity. */
async function recoverSourceIdentity(candidate: string, metadata: SessionMetadata, signal?: AbortSignal): Promise<{ token: string; metadata: SessionMetadata } | null> {
  const source = metadata.sourceToken;
  if (!candidate.startsWith('ovf_session_') || !source || source === candidate) return null;
  const response = await fetch('/api/identity', {
    signal, credentials: 'omit', cache: 'no-store', headers: { Authorization: 'Bearer ' + source },
  });
  if (!response.ok) return null;
  const profile = await response.json() as { issuer?: string; subject?: string; expires_at?: string; organizations?: unknown };
  const expiry = typeof profile.expires_at === 'string' ? Date.parse(profile.expires_at) : NaN;
  if (typeof profile.issuer !== 'string' || typeof profile.subject !== 'string' || !Array.isArray(profile.organizations) ||
      !Number.isFinite(expiry) || expiry <= Date.now() || (metadata.issuer && metadata.issuer !== profile.issuer)) return null;
  // This restores identity selection only. No tenant Principal comes from the source response.
  return { token: source, metadata: { ...metadata, sourceToken: undefined, expiresAt: expiry } };
}

// Never infer authority from a directory listing. Only a freshly authenticated login
// with one active membership can skip selection, after checking the issued session.
async function enterOnlyOrganization(source: string, signal: AbortSignal) {
  try {
    const profile = await organizationRequest<IdentityProfile>(source, '/api/identity', {signal});
    const active = profile.organizations.filter(org => org.status === 'active');
    if (active.length !== 1) return;
    const org = active[0];
    const session = await organizationRequest<OrganizationSessionResult>(source,
      '/api/organizations/' + encodeURIComponent(org.tenant_id) + '/session', {method:'POST', signal});
    const expiresAt = Date.parse(session.expires_at);
    if (!session.token?.startsWith('ovf_session_') || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
    const verified = await verifyToken(session.token, signal);
    if (verified.status === 'authenticated' && verified.principal.tenant_id === org.tenant_id &&
        verified.principal.user_id === org.user_id) return {token: session.token, verified, expiresAt};
  } catch (error) {
    if (signal.aborted) throw error;
    // A concurrent revocation or unavailable directory must leave the user identity-only.
  }
}

// Reauthorize through the existing provider session. Never select a different
// membership just because it has become the user's only active organization.
async function renewSession(config: AuthConfig, metadata: SessionMetadata, signal: AbortSignal) {
  if (!metadata.binding || metadata.issuer !== config.issuer || metadata.clientId !== config.client_id ||
      !document.querySelector('meta[name="openviet-login"][content="inline"]')) return;
  const session = await renewInline(config, metadata.binding, signal);
  if (!session) return;
  let token = session.token;
  let expiresAt = tokenExpiry(token, { apiBase: metadata.apiBase, expiresAt: session.expiresAt });
  const member = metadata.member;
  if (metadata.sourceToken) {
    if (!member) return;
    const profile = await organizationRequest<IdentityProfile>(token, '/api/identity', { signal });
    if (profile.issuer !== metadata.issuer || !profile.organizations.some(org => org.status === 'active' &&
        org.tenant_id === member.tenant_id && org.user_id === member.user_id)) return;
    const issued = await organizationRequest<OrganizationSessionResult>(token,
      '/api/organizations/' + encodeURIComponent(member.tenant_id) + '/session', { method: 'POST', signal });
    if (!issued.token?.startsWith('ovf_session_')) return;
    token = issued.token;
    expiresAt = Math.min(expiresAt ?? Infinity, Date.parse(issued.expires_at));
  }
  const verified = await verifyToken(token, signal);
  if (!expiresAt || !Number.isFinite(expiresAt) || expiresAt <= Date.now() + 125_000) return;
  if (member ? verified.status !== 'authenticated' || verified.principal.user_id !== member.user_id ||
      verified.principal.tenant_id !== member.tenant_id : verified.status !== 'pending') return;
  return { token, verified, metadata: { ...metadata, expiresAt, idToken: session.idToken,
    sourceToken: metadata.sourceToken ? session.token : undefined } };
}

export function IdentityProvider({ children, apiBaseUrl }: { children: React.ReactNode; apiBaseUrl?: string }) {
  installApiBaseUrlInterceptor(apiBaseUrl);
  const [status, setStatus] = useState<IdentityStatus>('loading');
  const [token, setToken] = useState('');
  const [principal, setPrincipal] = useState<PrincipalInfo | null>(null);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [serverUrl, setServerUrl] = useState(getApiBaseUrl);
  const desktop = window as unknown as { __TAURI_INTERNALS__?: { invoke?: unknown } };
  const canConfigureServer = !apiBaseUrl && typeof desktop.__TAURI_INTERNALS__?.invoke === 'function';
  const generation = useRef(0);
  const metadataRef = useRef<SessionMetadata>({ apiBase: getApiBaseUrl() });
  const activeToken = useRef('');
  const actionBusy = useRef(false);
  const recoveringToken = useRef('');

  const clear = useCallback(() => {
    generation.current += 1;
    activeToken.current = '';
    metadataRef.current = { apiBase: getApiBaseUrl() };
    forgetSession();
    clearOidcTransaction();
    setToken('');
    setPrincipal(null);
    setStatus('anonymous');
    setBusy(false);
    actionBusy.current = false;
  }, []);

  const clearExpired = useCallback(() => {
    const returnTo = safeReturnTo(window.location.pathname + window.location.search);
    clear();
    setError('Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.');
    navigate('/login?' + new URLSearchParams({ next: returnTo }), { replace: true });
  }, [clear]);

  const accept = useCallback((candidate: string, metadata: SessionMetadata, result: Verification) => {
    if (result.status === 'anonymous') {
      forgetSession();
      activeToken.current = '';
      setToken('');
      setPrincipal(null);
      setStatus('anonymous');
      setError(result.message);
      return;
    }
    if (metadata.binding) {
      metadata = { ...metadata, member: result.status === 'authenticated'
        ? { tenant_id: result.principal.tenant_id, user_id: result.principal.user_id } : undefined };
    }
    activeToken.current = candidate;
    metadataRef.current = metadata;
    saveSession(candidate, metadata);
    setToken(candidate);
    setPrincipal(result.status === 'authenticated' ? result.principal : null);
    setStatus(result.status);
    setError('');
  }, []);

  const expire = useCallback(() => {
    const candidate = activeToken.current;
    const metadata = metadataRef.current;
    if (!candidate.startsWith('ovf_session_') || !metadata.sourceToken || metadata.sourceToken === candidate) {
      clearExpired(); return;
    }
    if (recoveringToken.current === candidate) return;
    recoveringToken.current = candidate;
    const current = generation.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setPrincipal(null); setStatus('loading');
    void recoverSourceIdentity(candidate, metadata, controller.signal).catch(() => null).then(recovered => {
      if (activeToken.current !== candidate || generation.current !== current) return;
      if (recovered) {
        accept(recovered.token, recovered.metadata, { status: 'pending', message: 'Hãy chọn một tổ chức còn quyền truy cập.' });
        navigate('/setup', { replace: true });
      } else clearExpired();
    }).finally(() => {
      window.clearTimeout(timeout);
      if (recoveringToken.current === candidate) recoveringToken.current = '';
    });
  }, [accept, clearExpired]);

  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let disposed = false;
    setStatus('loading');
    setError('');
    const boot = async () => {
      rememberInvitation();
      await detectTauriDefaultApiUrl();
      if (disposed) return;
      setServerUrl(getApiBaseUrl());
      const [healthResponse, configResponse] = await Promise.all([
        fetch('/api/health', { signal: controller.signal, cache: 'no-store' }),
        fetch('/api/auth/config', { signal: controller.signal, cache: 'no-store' }),
      ]);
      if (!healthResponse.ok || !configResponse.ok) throw new Error('Không kết nối được hệ thống. Vui lòng thử lại.');
      const healthData = await healthResponse.json() as HealthInfo;
      const configData = await configResponse.json() as AuthConfig;
      if (disposed || generation.current !== current) return;
      setHealth(healthData);
      setConfig(configData);
      let saved = readSession();
      let callback: OidcSession | null = null;
      const isCallback = window.location.pathname === '/auth/callback';
      if (isCallback) {
        callback = await completeOidcPkceCallback(configData);
        if (!callback) throw new Error('Không có phiên đăng nhập để hoàn tất. Vui lòng bắt đầu lại.');
        saved = {
          token: callback.token,
          metadata: {
            apiBase: getApiBaseUrl(), expiresAt: callback.expiresAt, idToken: callback.idToken,
            issuer: callback.issuer, clientId: callback.clientId,
          },
        };
      }
      if (disposed || generation.current !== current) return;
      if (!saved.token) {
        activeToken.current = '';
        setToken('');
        setPrincipal(null);
        setStatus('anonymous');
        return;
      }
      if (saved.metadata.issuer && (saved.metadata.issuer !== configData.issuer || saved.metadata.clientId !== configData.client_id)) {
        clear();
        setError('Cấu hình đăng nhập đã thay đổi. Vui lòng đăng nhập lại.');
        return;
      }
      const expiresAt = tokenExpiry(saved.token, saved.metadata);
      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        const renewed = await renewSession(configData, saved.metadata, controller.signal);
        if (disposed || generation.current !== current) return;
        if (renewed) {
          accept(renewed.token, renewed.metadata, renewed.verified);
          return;
        }
        const recovered = await recoverSourceIdentity(saved.token, saved.metadata, controller.signal);
        if (disposed || generation.current !== current) return;
        if (recovered) {
          accept(recovered.token, recovered.metadata, { status: 'pending', message: 'Hãy chọn một tổ chức còn quyền truy cập.' });
          navigate('/setup', { replace: true });
        } else clearExpired();
        return;
      }
      let verified = await verifyToken(saved.token, controller.signal);
      if (verified.status === 'anonymous') {
        const recovered = await recoverSourceIdentity(saved.token, saved.metadata, controller.signal);
        if (recovered) {
          saved = recovered;
          verified = { status: 'pending', message: 'Hãy chọn một tổ chức còn quyền truy cập.' };
        }
      }
      if (disposed || generation.current !== current) return;
      if (verified.status === 'pending' && callback && configData.organizations_enabled && callback.returnTo !== '/invite') {
        const joined = await enterOnlyOrganization(saved.token, controller.signal);
        if (disposed || generation.current !== current) return;
        if (joined) {
          saved = {token:joined.token, metadata:{...saved.metadata, sourceToken:saved.token, expiresAt:joined.expiresAt}};
          verified = joined.verified;
        }
      }
      accept(saved.token, saved.metadata, verified);
      if (verified.status === 'pending') {
        const here = location.pathname;
        if (!callback && (here === '/setup' || here === '/invite' || here === '/account' ||
            (configData.organizations_enabled && (here === '/' || here === '/verify-email' || here === '/forgot-password')))) return;
        const destination = callback?.returnTo || (here === '/login' ? new URLSearchParams(location.search).get('next') : here + location.search);
        navigate(pendingDestination(destination, !!configData.organizations_enabled), {replace:true});
      } else if (callback) navigate(verified.status === 'authenticated' ? loginDestination(callback.returnTo, verified.principal.can_access_workbench) : '/login', { replace: true });
    };
    void boot().catch((reason: unknown) => {
      if (disposed || generation.current !== current) return;
      const message = controller.signal.aborted ? 'Kết nối phản hồi quá lâu. Vui lòng thử lại.'
        : reason instanceof Error ? reason.message : 'Không khởi tạo được phiên đăng nhập.';
      setError(message);
      if (window.location.pathname === '/auth/callback') {
        forgetSession();
        activeToken.current = '';
        setToken('');
        setPrincipal(null);
        setStatus('anonymous');
        navigate('/login', { replace: true });
      } else setStatus('error');
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [apiBaseUrl, revision, accept, clearExpired, clear]);

  const signIn = useCallback(async (options: { loginHint?: string; returnTo?: string; provider?: 'google' } = {}) => {
    if (actionBusy.current) return;
    if (!config) {
      setError('Đang tải cấu hình đăng nhập. Vui lòng thử lại.');
      return;
    }
    actionBusy.current = true;
    setBusy(true);
    setError('');
    try {
      const next = options.returnTo ?? new URLSearchParams(window.location.search).get('next');
      await startOidcPkceLogin(config, {
        loginHint: options.loginHint, returnTo: safeReturnTo(next), redirectPath: '/auth/callback',
        idpHint: options.provider === 'google' ? config.google_provider_id || undefined : undefined,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không mở được trang đăng nhập.');
      setBusy(false);
      actionBusy.current = false;
    }
  }, [config]);

  const acceptLogin = useCallback(async (session: OidcSession, signal: AbortSignal) => {
    const current = generation.current;
    if (!config || config.issuer !== session.issuer || config.client_id !== session.clientId) {
      throw new Error('Cấu hình đăng nhập đã thay đổi. Vui lòng tải lại trang.');
    }
    const result = await verifyToken(session.token, signal);
    if (signal.aborted || generation.current !== current) return;
    if (result.status === 'anonymous') throw new Error(result.message);
    const joined = result.status === 'pending' && config.organizations_enabled && session.returnTo !== '/invite'
      ? await enterOnlyOrganization(session.token, signal) : undefined;
    if (signal.aborted || generation.current !== current) return;
    const verified = joined?.verified ?? result;
    accept(joined?.token ?? session.token, { apiBase:getApiBaseUrl(), issuer:session.issuer, clientId:session.clientId,
      expiresAt:joined?.expiresAt ?? session.expiresAt, idToken:session.idToken, binding:session.binding,
      sourceToken:joined ? session.token : undefined }, verified);
    const destination = verified.status === 'pending'
      ? pendingDestination(session.returnTo, !!config.organizations_enabled)
      : loginDestination(session.returnTo, verified.principal.can_access_workbench);
    navigate(destination, {replace:true});
  }, [config, accept]);

  const signOut = useCallback(async () => {
    const metadata = metadataRef.current;
    const endpoint = safeIdentityUrl(config?.end_session_url);
    const previousToken = activeToken.current;
    clear();
    if (previousToken.startsWith('ovf_session_')) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 3000);
      try { await fetch('/api/auth/session/logout', { method: 'POST', signal: controller.signal, headers: { Authorization: 'Bearer ' + previousToken } }); }
      catch { /* Local logout remains effective when the server cannot be reached. */ }
      finally { window.clearTimeout(timeout); }
    }
    setError('');
    navigate('/login', { replace: true });
    if (document.querySelector('meta[name="openviet-login"][content="inline"]')) {
      if ((metadata.binding || metadata.idToken) && metadata.issuer === config?.issuer && metadata.clientId === config?.client_id) {
        await fetch('/__ovf/id/logout', {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({hint:metadata.idToken, binding:metadata.binding}), signal:AbortSignal.timeout(5000), redirect:'error'}).catch(() => {});
      }
      return;
    }
    if (endpoint) {
      const url = new URL(endpoint);
      // Rauthy derives the client from id_token_hint. Do not send a hint to a changed provider.
      if (metadata.idToken && metadata.issuer === config?.issuer && metadata.clientId === config?.client_id) {
        url.searchParams.set('id_token_hint', metadata.idToken);
        url.searchParams.set('post_logout_redirect_uri', new URL('/login', window.location.origin).toString());
      }
      window.location.assign(url.toString());
    }
  }, [clear, config]);

  const applyDeveloperToken = useCallback(async (raw: string): Promise<boolean> => {
    if (config?.allow_developer_login !== true || actionBusy.current) return false;
    const candidate = raw.trim().replace(/^Bearer\s+/i, '');
    if (!candidate || candidate.length > 65_536) {
      setError('Vui lòng nhập token phát triển hợp lệ.');
      return false;
    }
    actionBusy.current = true;
    const current = ++generation.current;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const metadata: SessionMetadata = { apiBase: getApiBaseUrl() };
      const expiresAt = tokenExpiry(candidate, metadata);
      if (expiresAt !== undefined && expiresAt <= Date.now()) {
        setError('Token phát triển đã hết hạn.');
        return false;
      }
      const verified = await verifyToken(candidate, controller.signal);
      if (current !== generation.current) return false;
      accept(candidate, metadata, verified);
      if (verified.status === 'pending') navigate(pendingDestination('/', !!config?.organizations_enabled), { replace: true });
      return verified.status === 'authenticated';
    } catch {
      if (current === generation.current) setError('Không kiểm tra được token. Vui lòng kiểm tra kết nối và thử lại.');
      return false;
    } finally {
      window.clearTimeout(timeout);
      if (current === generation.current) {
        setBusy(false);
        actionBusy.current = false;
      }
    }
  }, [accept, config]);

  const adoptOrganizationSession = useCallback(async (session: OrganizationSessionResult): Promise<void> => {
    if (!session.token?.startsWith('ovf_session_') || !Number.isFinite(Date.parse(session.expires_at))) {
      throw new Error('Máy chủ trả về phiên tổ chức không hợp lệ.');
    }
    const previousToken = activeToken.current;
    const previousMetadata = metadataRef.current;
    const verified = await verifyToken(session.token);
    if (verified.status !== 'authenticated') throw new Error('Không xác nhận được quyền vào tổ chức.');
    if (activeToken.current !== previousToken) throw new Error('Phiên làm việc đã thay đổi. Vui lòng thử lại.');
    const sourceToken = previousMetadata.sourceToken || (previousToken.startsWith('ovf_session_') ? session.token : previousToken);
    accept(session.token, { ...previousMetadata, sourceToken, expiresAt: Date.parse(session.expires_at) }, verified);
    if (previousToken.startsWith('ovf_session_') && previousToken !== session.token) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 3000);
      try { await fetch('/api/auth/session/logout', { method: 'POST', signal: controller.signal, headers: { Authorization: 'Bearer ' + previousToken } }); }
      catch { /* The previous token still has a server-enforced short expiry. */ }
      finally { window.clearTimeout(timeout); }
    }
  }, [accept]);

  const configureServer = useCallback(async (raw: string): Promise<boolean> => {
    if (!canConfigureServer || actionBusy.current) return false;
    let next: string;
    try {
      const url = new URL(raw.trim());
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
      next = url.toString().replace(/\/+$/, '');
    } catch {
      setError('Vui lòng nhập địa chỉ máy chủ HTTP hoặc HTTPS hợp lệ, không kèm thông tin đăng nhập.');
      return false;
    }
    actionBusy.current = true;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      // Never send an existing bearer token or cookies to a newly selected server.
      const response = await fetch(next + '/api/health', { signal: controller.signal, credentials: 'omit', cache: 'no-store' });
      const body = await response.json() as Partial<HealthInfo>;
      if (!response.ok || body.status !== 'ok' || typeof body.documents_enabled !== 'boolean') throw new Error();
      clear();
      setServerUrl(setApiBaseUrl(next));
      setConfig(null);
      setHealth(null);
      setStatus('loading');
      setRevision((value) => value + 1);
      navigate('/login', { replace: true });
      return true;
    } catch {
      setError('Chưa kết nối được máy chủ. Hãy kiểm tra địa chỉ, mạng và quyền kết nối của ứng dụng Desktop.');
      return false;
    } finally {
      window.clearTimeout(timeout);
      actionBusy.current = false;
      setBusy(false);
    }
  }, [canConfigureServer, clear]);

  useEffect(() => {
    if (!token || (status !== 'authenticated' && status !== 'pending')) return;
    const metadata = metadataRef.current;
    const expiresAt = tokenExpiry(token, metadata);
    let timer: number | undefined;
    let checking = false;
    let renewing = false;
    let allowed = Boolean(config && metadata.binding);
    const current = generation.current;
    const controller = new AbortController();
    const valid = () => activeToken.current === token && current === generation.current &&
      !controller.signal.aborted && recoveringToken.current !== token;
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(checkExpiry, Math.min(2_147_483_647, Math.max(0, delay)));
    };
    const checkExpiry = async () => {
      if (!valid() || renewing || expiresAt === undefined) return;
      const left = expiresAt - Date.now();
      if (allowed && config && left <= 120_000) {
        renewing = true;
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)]);
          const next = await renewSession(config, metadata, signal);
          if (!valid()) return;
          if (next) {
            accept(next.token, next.metadata, next.verified);
            return;
          }
          allowed = false;
        } catch {
          // A transient outage must not discard the still-valid current session.
          if (valid() && Date.now() < expiresAt) {
            schedule(Math.min(15_000, expiresAt - Date.now()));
            return;
          }
        } finally { renewing = false; }
      }
      if (!valid()) return;
      if (expiresAt <= Date.now()) expire();
      else schedule(expiresAt - Date.now() - (allowed ? 120_000 : 0));
    };
    void checkExpiry();
    const recheck = async () => {
      if (!valid() || checking || renewing || document.visibilityState !== 'visible') return;
      if (expiresAt !== undefined && expiresAt - Date.now() <= (allowed ? 120_000 : 0)) return checkExpiry();
      checking = true;
      try {
        const result = await verifyToken(token, controller.signal);
        if (!valid() || renewing) return;
        if (result.status === 'anonymous') expire();
        else if (result.status === 'authenticated') setPrincipal(result.principal);
        else if (result.status === 'pending' && status === 'authenticated') {
          accept(token, metadataRef.current, result);
          navigate('/setup', { replace: true });
        }
      } catch { /* Network failure is not evidence of logout; protected APIs still enforce authorization. */ }
      finally { checking = false; }
    };
    const unauthorized = (event: Event) => {
      if (!valid() || (event as CustomEvent<{ token?: string }>).detail?.token !== token) return;
      if (expiresAt !== undefined && Date.now() >= expiresAt && allowed) void checkExpiry();
      else expire();
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener(UNAUTHORIZED_EVENT, unauthorized);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener(UNAUTHORIZED_EVENT, unauthorized);
    };
  }, [token, status, config, accept, expire]);

  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const clearError = useCallback(() => setError(''), []);
  const value = useMemo<IdentityContextValue>(() => ({
    status, token, identityToken: metadataRef.current.sourceToken || token, adoptOrganizationSession, principal, config, health, error, busy, serverUrl, canConfigureServer, configureServer,
    signIn, acceptLogin, signOut, applyDeveloperToken, retry, clearError,
  }), [status, token, adoptOrganizationSession, principal, config, health, error, busy, serverUrl, canConfigureServer, configureServer, signIn, acceptLogin, signOut, applyDeveloperToken, retry, clearError]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
}

export function useIdentity(): IdentityContextValue {
  const value = useContext(IdentityContext);
  if (!value) throw new Error('useIdentity requires IdentityProvider');
  return value;
}
