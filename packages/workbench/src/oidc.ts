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
  binding?: string;
  /** Used exclusively as a provider logout hint, never as an API bearer token. */
  idToken?: string;
  issuer: string;
  clientId: string;
}

export interface OidcLoginOptions {
  idpHint?: string;
  loginHint?: string;
  returnTo?: string;
  redirectPath?: string;
  popup?: Window;
}

let callbackFlight: { key: string; promise: Promise<OidcSession | null> } | null = null;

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

async function prepareAuthorization(config: AuthConfig, options: OidcLoginOptions) {
  const authorizeUrl = safeIdentityUrl(config.authorize_url);
  if (!config.oidc_pkce_enabled || !authorizeUrl || !config.client_id || !config.issuer) {
    throw new Error('Hệ thống đăng nhập chưa sẵn sàng. Vui lòng liên hệ quản trị viên.');
  }
  if (!crypto.subtle) throw new Error('Đăng nhập cần kết nối HTTPS hoặc máy chủ phát triển cục bộ.');
  const verifier = randomUrlSafe(48);
  const state = randomUrlSafe(24);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const path = options.redirectPath ?? window.location.pathname;
  if (!path.startsWith('/') || path.startsWith('//') || /[\\?#]/.test(path)) {
    throw new Error('Địa chỉ quay lại ứng dụng không hợp lệ.');
  }
  const redirectUri = new URL(path, window.location.origin).toString();
  const stored: StoredPkceState = {
    verifier, state, redirectUri,
    returnTo: safeReturnTo(options.returnTo),
    createdAt: Date.now(), issuer: config.issuer, clientId: config.client_id,
  };
  // If session storage is blocked, stop before leaving: otherwise the callback cannot be verified.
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
  url.searchParams.set('code_challenge', base64UrlEncode(new Uint8Array(digest)));
  url.searchParams.set('code_challenge_method', 'S256');
  if (options.loginHint?.trim()) url.searchParams.set('login_hint', options.loginHint.trim().slice(0, 254));
  if (options.idpHint && options.idpHint === config.google_provider_id) url.searchParams.set('idp_hint', options.idpHint);
  return url;
}

export async function startOidcPkceLogin(config: AuthConfig, options: OidcLoginOptions = {}): Promise<void> {
  const url = await prepareAuthorization(config, options);
  if (options.popup) options.popup.location.href = url.toString();
  else window.location.assign(url.toString());
}

export async function prepareInlineLogin(config: AuthConfig, returnTo: string) {
  const url = await prepareAuthorization(config, { redirectPath: '/auth/callback', returnTo });
  return { state: url.searchParams.get('state')!, challenge: url.searchParams.get('code_challenge')! };
}

export function completeInlineLogin(config: AuthConfig, query: string) {
  return exchangeCallback(config, new URLSearchParams(query), '/auth/callback');
}

/** A background exchange must never take the interactive login's PKCE state. */
export async function renewInline(config: AuthConfig,binding:string,signal:AbortSignal) {
  if(!config.issuer || !config.client_id || !config.oidc_pkce_enabled) return;
  const verifier=randomUrlSafe(48),state=randomUrlSafe(24);
  const challenge=base64UrlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
  const transaction:StoredPkceState={verifier,state,issuer:config.issuer,clientId:config.client_id,
    redirectUri:location.origin+'/auth/callback',returnTo:'/',createdAt:Date.now()};
  const response=await fetch('/__ovf/id/renew',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
    redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({binding,state,challenge})});
  if([400,401,403,404].includes(response.status))return;
  if(!response.ok)throw Error('Không thể kết nối OpenViệt ID');
  const {query}=await response.json();
  if(typeof query!=='string')return;
  return exchangeCallback(config,new URLSearchParams(query),'/auth/callback',transaction,signal);
}

async function exchangeCallback(config: AuthConfig, params: URLSearchParams, expectedPath = window.location.pathname,
  transaction?:StoredPkceState, signal?:AbortSignal): Promise<OidcSession> {
  let stored: StoredPkceState;
  try {
    if(transaction)stored=transaction;
    else {
      const raw = window.sessionStorage.getItem(PKCE_STATE_KEY);
      clearOidcTransaction();
      if (!raw) throw new Error();
      stored = JSON.parse(raw) as StoredPkceState;
    }
    const redirect = new URL(stored.redirectUri);
    if (
      typeof stored.state !== 'string' || typeof stored.verifier !== 'string' ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(stored.verifier) ||
      typeof stored.createdAt !== 'number' || !Number.isFinite(stored.createdAt) ||
      Date.now() - stored.createdAt > TRANSACTION_TTL || stored.createdAt > Date.now() + 30_000 ||
      redirect.origin !== window.location.origin || redirect.pathname !== expectedPath ||
      redirect.search || redirect.hash ||
      stored.issuer !== config.issuer || stored.clientId !== config.client_id
    ) throw new Error();
  } catch {
    throw new Error('Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.');
  }
  if (params.getAll('state').length !== 1 || params.get('state') !== stored.state) {
    throw new Error('Không xác minh được phiên đăng nhập. Vui lòng bắt đầu lại.');
  }
  if (params.has('iss') && (params.getAll('iss').length !== 1 || params.get('iss') !== config.issuer)) {
    throw new Error('Nhà cung cấp đăng nhập không khớp. Vui lòng bắt đầu lại.');
  }
  if (params.has('error')) throw new Error('Đăng nhập đã bị hủy hoặc chưa được chấp thuận. Bạn có thể thử lại.');
  const code = params.get('code');
  if (!code || params.getAll('code').length !== 1) throw new Error('Thiếu mã xác thực. Vui lòng đăng nhập lại.');
  const tokenUrl = safeIdentityUrl(config.token_url);
  if (!config.oidc_pkce_enabled || !tokenUrl || !config.client_id) {
    throw new Error('Dịch vụ đăng nhập chưa được cấu hình đầy đủ.');
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(tokenUrl, {
      method: 'POST',
      signal: signal ? AbortSignal.any([controller.signal,signal]) : controller.signal,
      redirect:'error', credentials: 'omit',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: config.client_id, code,
        redirect_uri: stored.redirectUri, code_verifier: stored.verifier,
      }).toString(),
    });
    const body: { access_token?: unknown; id_token?: unknown; expires_in?: unknown; token_type?: unknown } = await response.json();
    if (!response.ok) throw new Error('Không đổi được mã đăng nhập. Vui lòng đăng nhập lại.');
    if (typeof body.access_token !== 'string' || !body.access_token ||
        (body.token_type !== undefined && String(body.token_type).toLowerCase() !== 'bearer')) {
      throw new Error('Dịch vụ đăng nhập không cấp access token hợp lệ.');
    }
    const expiresIn = Number(body.expires_in);
    return {
      token: body.access_token,
      returnTo: safeReturnTo(stored.returnTo),
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : undefined,
      idToken: typeof body.id_token === 'string' ? body.id_token : undefined,
      issuer: stored.issuer,
      clientId: stored.clientId,
    };
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Dịch vụ đăng nhập phản hồi quá lâu. Vui lòng thử lại.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

/** StrictMode / concurrent callers share a single authorization-code exchange. */
export function completeOidcPkceCallback(config: AuthConfig): Promise<OidcSession | null> {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('code') && !params.has('error') && !params.has('state')) return Promise.resolve(null);
  const key = window.location.pathname + window.location.search;
  if (callbackFlight?.key === key) return callbackFlight.promise;
  const promise = exchangeCallback(config, params).finally(() => {
    // Remove one-use codes and provider errors even when validation fails.
    if (window.location.pathname + window.location.search === key) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  });
  callbackFlight = { key, promise };
  return promise;
}

const popupMarker = 'ovf:oidc:workspace-popup';
export function isWorkspaceCallback() {
  try {
    return window === window.top && sessionStorage.getItem(popupMarker) === '1' &&
      new URLSearchParams(location.search).has('state');
  } catch { return false; }
}

// Keep PKCE and the resulting access token solely in the ERP document. The
// provider opens at top level and returns to the existing registered ERP root.
export async function loginInWorkspace(config: AuthConfig, signal: AbortSignal) {
  const win = window.open('about:blank', '_blank', 'popup,width=540,height=720');
  if (!win) throw Error('Hãy cho phép cửa sổ đăng nhập ERP và thử lại.');
  try {
    win.opener = null;
    win.sessionStorage.setItem(popupMarker, '1');
    await startOidcPkceLogin(config, {popup:win, redirectPath:'/'});
    const end = Date.now() + TRANSACTION_TTL;
    while (!signal.aborted && !win.closed && Date.now() < end) {
      await new Promise(resolve => setTimeout(resolve, 250));
      let url: URL;
      try { url = new URL(win.location.href); } catch { continue; }
      if (url.origin === location.origin && url.pathname === '/' && url.searchParams.has('state')) {
        return await exchangeCallback(config, url.searchParams);
      }
    }
    throw Error('Phiên đăng nhập đã đóng hoặc hết hạn.');
  } finally {
    win.close();
    clearOidcTransaction();
  }
}
