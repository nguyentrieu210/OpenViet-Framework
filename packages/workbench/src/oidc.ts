import type { AuthConfig } from './types';
import { safeIdentityUrl, safeReturnTo } from './identity/navigation';

const PKCE_STATE_KEY = 'ovf:oidc:pkce';
const TRANSACTION_TTL = 10 * 60 * 1000;

interface StoredPkceState {
  verifier: string;
  state: string;
  redirectUri: string;
  returnTo: string;
  createdAt: number;
  issuer: string;
  clientId: string;
}

export interface OidcSession {
  token: string;
  returnTo: string;
  expiresAt?: number;
  /** Used exclusively as a provider logout hint, never as an API bearer token. */
  idToken?: string;
  issuer: string;
  clientId: string;
}

export interface OidcLoginOptions {
  loginHint?: string;
  returnTo?: string;
  redirectPath?: string;
}

export interface PreparedOidcLogin {
  authorizeUrl: string;
  state: string;
  redirectUri: string;
}

let callbackFlight: { key: string; promise: Promise<OidcSession> } | null = null;

function base64UrlEncode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomUrlSafe(byteLength: number): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(byteLength)));
}

export function clearOidcTransaction(): void {
  callbackFlight = null;
  try { window.sessionStorage.removeItem(PKCE_STATE_KEY); } catch { /* Storage can be unavailable. */ }
}

/** A cancelled older dialog must not erase a newer login transaction. */
export function cancelOidcTransaction(expectedState: string): void {
  try {
    const raw = window.sessionStorage.getItem(PKCE_STATE_KEY);
    if (raw && (JSON.parse(raw) as StoredPkceState).state === expectedState) clearOidcTransaction();
  } catch { /* Nothing usable remains to cancel. */ }
}

export async function prepareOidcPkceLogin(
  config: AuthConfig, options: OidcLoginOptions = {}, signal?: AbortSignal,
): Promise<PreparedOidcLogin> {
  signal?.throwIfAborted();
  const authorizeUrl = safeIdentityUrl(config.authorize_url);
  if (!config.oidc_pkce_enabled || !authorizeUrl || !config.client_id || !config.issuer) {
    throw new Error('Hệ thống đăng nhập chưa sẵn sàng. Vui lòng liên hệ quản trị viên.');
  }
  if (!crypto.subtle) throw new Error('Đăng nhập cần kết nối HTTPS hoặc máy chủ phát triển cục bộ.');
  const verifier = randomUrlSafe(48);
  const state = randomUrlSafe(24);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  signal?.throwIfAborted();
  const path = options.redirectPath ?? window.location.pathname;
  if (!path.startsWith('/') || path.startsWith('//') || /[\\?#\u0000-\u001f]/.test(path)) {
    throw new Error('Địa chỉ quay lại ứng dụng không hợp lệ.');
  }
  const redirectUri = new URL(path, window.location.origin).toString();
  const stored: StoredPkceState = {
    verifier, state, redirectUri,
    returnTo: safeReturnTo(options.returnTo),
    createdAt: Date.now(), issuer: config.issuer, clientId: config.client_id,
  };
  try {
    window.sessionStorage.setItem(PKCE_STATE_KEY, JSON.stringify(stored));
  } catch {
    throw new Error('Trình duyệt đang chặn lưu phiên. Hãy cho phép lưu trữ cho trang này rồi thử lại.');
  }
  callbackFlight = null;
  const url = new URL(authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.client_id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', config.scopes || 'openid profile email');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', randomUrlSafe(24));
  url.searchParams.set('code_challenge', base64UrlEncode(new Uint8Array(digest)));
  url.searchParams.set('code_challenge_method', 'S256');
  if (options.loginHint?.trim()) url.searchParams.set('login_hint', options.loginHint.trim().slice(0, 254));
  return { authorizeUrl: url.toString(), state, redirectUri };
}

export async function startOidcPkceLogin(config: AuthConfig, options: OidcLoginOptions = {}): Promise<void> {
  const transaction = await prepareOidcPkceLogin(config, options);
  window.location.assign(transaction.authorizeUrl);
}

async function exchangeCallback(config: AuthConfig, callback: URL, signal?: AbortSignal): Promise<OidcSession> {
  signal?.throwIfAborted();
  let stored: StoredPkceState;
  try {
    const raw = window.sessionStorage.getItem(PKCE_STATE_KEY);
    if (!raw) throw new Error();
    stored = JSON.parse(raw) as StoredPkceState;
    const redirect = new URL(stored.redirectUri);
    if (
      typeof stored.state !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(stored.state) ||
      typeof stored.verifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(stored.verifier) ||
      typeof stored.createdAt !== 'number' || !Number.isFinite(stored.createdAt) ||
      Date.now() - stored.createdAt > TRANSACTION_TTL || stored.createdAt > Date.now() + 30_000 ||
      redirect.origin !== window.location.origin || redirect.origin !== callback.origin ||
      redirect.pathname !== callback.pathname || redirect.search || redirect.hash ||
      stored.issuer !== config.issuer || stored.clientId !== config.client_id
    ) throw new Error();
  } catch {
    throw new Error('Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.');
  }
  const params = callback.searchParams;
  if (params.getAll('state').length !== 1 || params.get('state') !== stored.state) {
    throw new Error('Không xác minh được phiên đăng nhập. Vui lòng bắt đầu lại.');
  }
  if (params.has('iss') && (params.getAll('iss').length !== 1 || params.get('iss') !== config.issuer)) {
    throw new Error('Nhà cung cấp đăng nhập không khớp. Vui lòng bắt đầu lại.');
  }
  // Consume only a callback bound to this transaction, before issuing a one-use exchange.
  window.sessionStorage.removeItem(PKCE_STATE_KEY);
  if (params.has('error')) throw new Error('Đăng nhập đã bị hủy hoặc chưa được chấp thuận. Bạn có thể thử lại.');
  const code = params.get('code');
  if (!code || code.length > 4096 || params.getAll('code').length !== 1) {
    throw new Error('Thiếu mã xác thực. Vui lòng đăng nhập lại.');
  }
  const tokenUrl = safeIdentityUrl(config.token_url);
  if (!config.oidc_pkce_enabled || !tokenUrl || !config.client_id) {
    throw new Error('Dịch vụ đăng nhập chưa được cấu hình đầy đủ.');
  }
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 20_000);
  try {
    signal?.throwIfAborted();
    const response = await fetch(tokenUrl, {
      method: 'POST', signal: controller.signal, credentials: 'omit',
      redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: config.client_id, code,
        redirect_uri: stored.redirectUri, code_verifier: stored.verifier,
      }).toString(),
    });
    const body: { access_token?: unknown; id_token?: unknown; expires_in?: unknown; token_type?: unknown } = await response.json();
    signal?.throwIfAborted();
    if (!response.ok) throw new Error('Không đổi được mã đăng nhập. Vui lòng đăng nhập lại.');
    if (typeof body.access_token !== 'string' || !body.access_token || body.access_token.length > 65_536 ||
        (body.token_type !== undefined && String(body.token_type).toLowerCase() !== 'bearer')) {
      throw new Error('Dịch vụ đăng nhập không cấp access token hợp lệ.');
    }
    const expiresIn = Number(body.expires_in);
    return {
      token: body.access_token, returnTo: safeReturnTo(stored.returnTo),
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined,
      idToken: typeof body.id_token === 'string' && body.id_token.length <= 65_536 ? body.id_token : undefined,
      issuer: stored.issuer, clientId: stored.clientId,
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (controller.signal.aborted) throw new Error('Dịch vụ đăng nhập phản hồi quá lâu. Vui lòng thử lại.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/** Complete an authorization response without navigating or trusting provider HTML. */
export function completeOidcPkceRedirect(
  config: AuthConfig, destination: string, signal?: AbortSignal,
): Promise<OidcSession> {
  let callback: URL;
  try {
    if (/[\\\u0000-\u001f]/.test(destination)) throw new Error();
    callback = new URL(destination, window.location.origin);
    if (callback.origin !== window.location.origin || callback.username || callback.password || callback.hash) throw new Error();
  } catch {
    return Promise.reject(new Error('Địa chỉ xác thực quay lại không hợp lệ.'));
  }
  const key = `${config.issuer}|${config.client_id}|${callback.href}`;
  if (callbackFlight?.key === key) return callbackFlight.promise;
  const promise = exchangeCallback(config, callback, signal);
  callbackFlight = { key, promise };
  return promise;
}

/** StrictMode / concurrent callers share a single authorization-code exchange. */
export function completeOidcPkceCallback(config: AuthConfig): Promise<OidcSession | null> {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('code') && !params.has('error') && !params.has('state')) return Promise.resolve(null);
  const key = window.location.pathname + window.location.search;
  return completeOidcPkceRedirect(config, window.location.href).finally(() => {
    if (window.location.pathname + window.location.search === key) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  });
}
