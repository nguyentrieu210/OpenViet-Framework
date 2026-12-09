import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { detectTauriDefaultApiUrl, getApiBaseUrl, installApiBaseUrlInterceptor, setApiBaseUrl } from '../api';
import { clearOidcTransaction, completeOidcPkceCallback, startOidcPkceLogin, type OidcSession } from '../oidc';
import type { AuthConfig, HealthInfo, PrincipalInfo } from '../types';
import { navigate, safeIdentityUrl, safeReturnTo } from './navigation';

const TOKEN_KEY = 'ovf:session:token';
const META_KEY = 'ovf:session:metadata';
export const UNAUTHORIZED_EVENT = 'ovf:unauthorized';

export type IdentityStatus = 'loading' | 'anonymous' | 'authenticated' | 'pending' | 'error';
interface SessionMetadata {
  apiBase: string;
  expiresAt?: number;
  idToken?: string;
  issuer?: string;
  clientId?: string;
}

export interface IdentityContextValue {
  status: IdentityStatus;
  token: string;
  principal: PrincipalInfo | null;
  config: AuthConfig | null;
  health: HealthInfo | null;
  error: string;
  busy: boolean;
  serverUrl: string;
  canConfigureServer: boolean;
  configureServer: (next: string) => Promise<boolean>;
  signIn: (options?: { loginHint?: string; returnTo?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  acceptEmbeddedSession: (session: OidcSession, signal?: AbortSignal) => Promise<'authenticated' | 'pending'>;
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
    return { status: 'anonymous', message: 'Tài khoản này chưa được phép truy cập. Vui lòng liên hệ quản trị viên.' };
  }
  if (!response.ok) throw new Error('Không kiểm tra được phiên đăng nhập. Vui lòng thử lại.');
  if (typeof body.user_id !== 'string' || typeof body.tenant_id !== 'string' ||
      !Array.isArray(body.roles) || !body.roles.every((role) => typeof role === 'string')) {
    throw new Error('Máy chủ trả về thông tin tài khoản không hợp lệ.');
  }
  return { status: 'authenticated', principal: body as PrincipalInfo };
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

  const expire = useCallback(() => {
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
    activeToken.current = candidate;
    metadataRef.current = metadata;
    saveSession(candidate, metadata);
    setToken(candidate);
    setPrincipal(result.status === 'authenticated' ? result.principal : null);
    setStatus(result.status);
    setError('');
  }, []);

  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let disposed = false;
    setStatus('loading');
    setError('');
    const boot = async () => {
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
        expire();
        return;
      }
      const verified = await verifyToken(saved.token, controller.signal);
      if (disposed || generation.current !== current) return;
      accept(saved.token, saved.metadata, verified);
      if (verified.status === 'pending') navigate('/setup', { replace: true });
      else if (callback) navigate(verified.status === 'authenticated' ? callback.returnTo : '/login', { replace: true });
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
  }, [apiBaseUrl, revision, accept, expire, clear]);

  const signIn = useCallback(async (options: { loginHint?: string; returnTo?: string } = {}) => {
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
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không mở được trang đăng nhập.');
      setBusy(false);
      actionBusy.current = false;
    }
  }, [config]);

  const acceptEmbeddedSession = useCallback(async (session: OidcSession, signal?: AbortSignal): Promise<'authenticated' | 'pending'> => {
    signal?.throwIfAborted();
    if (!config?.oidc_pkce_enabled || session.issuer !== config.issuer || session.clientId !== config.client_id ||
        typeof session.token !== 'string' || !session.token || session.token.length > 65_536) {
      throw new Error('Phiên đăng nhập không khớp với ứng dụng. Vui lòng thử lại.');
    }
    if (actionBusy.current) throw new Error('Đang xử lý phiên đăng nhập. Vui lòng chờ.');
    actionBusy.current = true;
    const current = ++generation.current;
    setBusy(true);
    setError('');
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const metadata: SessionMetadata = {
        apiBase: getApiBaseUrl(), expiresAt: session.expiresAt, idToken: session.idToken,
        issuer: session.issuer, clientId: session.clientId,
      };
      const expiresAt = tokenExpiry(session.token, metadata);
      if (expiresAt !== undefined && expiresAt <= Date.now()) throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng thử lại.');
      const verified = await verifyToken(session.token, controller.signal);
      signal?.throwIfAborted();
      if (current !== generation.current) throw new DOMException('Cancelled', 'AbortError');
      if (verified.status === 'anonymous') throw new Error(verified.message);
      accept(session.token, metadata, verified);
      navigate(verified.status === 'pending' ? '/setup' : safeReturnTo(session.returnTo), { replace: true });
      return verified.status;
    } catch (reason) {
      if (current === generation.current && !signal?.aborted) {
        setError(reason instanceof Error ? reason.message : 'Không kiểm tra được phiên đăng nhập.');
      }
      throw reason;
    } finally {
      window.clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      if (current === generation.current) {
        actionBusy.current = false;
        setBusy(false);
      }
    }
  }, [accept, config]);

  const signOut = useCallback(async () => {
    const metadata = metadataRef.current;
    const endpoint = safeIdentityUrl(config?.end_session_url);
    clear();
    setError('');
    navigate('/login', { replace: true });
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
      if (verified.status === 'pending') navigate('/setup', { replace: true });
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
    const expiresAt = tokenExpiry(token, metadataRef.current);
    const timer = expiresAt === undefined ? undefined : window.setTimeout(
      expire, Math.max(0, Math.min(expiresAt - Date.now(), 2_147_483_647))
    );
    let checking = false;
    const controller = new AbortController();
    const recheck = async () => {
      if (checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const result = await verifyToken(token, controller.signal);
        if (activeToken.current !== token || controller.signal.aborted) return;
        if (result.status === 'anonymous') expire();
        else if (result.status === 'pending' && status === 'authenticated') {
          accept(token, metadataRef.current, result);
          navigate('/setup', { replace: true });
        }
      } catch { /* Network failure is not evidence of logout; protected APIs still enforce authorization. */ }
      finally { checking = false; }
    };
    const unauthorized = (event: Event) => {
      if ((event as CustomEvent<{ token?: string }>).detail?.token === activeToken.current) expire();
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
  }, [token, status, accept, expire]);

  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const clearError = useCallback(() => setError(''), []);
  const value = useMemo<IdentityContextValue>(() => ({
    status, token, principal, config, health, error, busy, serverUrl, canConfigureServer, configureServer,
    signIn, signOut, acceptEmbeddedSession, applyDeveloperToken, retry, clearError,
  }), [status, token, principal, config, health, error, busy, serverUrl, canConfigureServer, configureServer, signIn, signOut, acceptEmbeddedSession, applyDeveloperToken, retry, clearError]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
}

export function useIdentity(): IdentityContextValue {
  const value = useContext(IdentityContext);
  if (!value) throw new Error('useIdentity requires IdentityProvider');
  return value;
}
