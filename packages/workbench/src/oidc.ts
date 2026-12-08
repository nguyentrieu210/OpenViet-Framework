import type { AuthConfig } from './types';

const PKCE_STATE_KEY = 'ovf:oidc:pkce';

interface StoredPkceState {
  verifier: string;
  state: string;
  redirectUri: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomUrlSafe(byteLength: number): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

async function sha256Base64Url(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export async function startOidcPkceLogin(config: AuthConfig): Promise<void> {
  if (!config.oidc_pkce_enabled || !config.authorize_url || !config.client_id) {
    throw new Error('OIDC PKCE chưa được cấu hình đầy đủ trên máy chủ.');
  }
  const verifier = randomUrlSafe(48);
  const state = randomUrlSafe(24);
  const challenge = await sha256Base64Url(verifier);
  const redirectUri = `${window.location.origin}${window.location.pathname}`;

  const stored: StoredPkceState = { verifier, state, redirectUri };
  window.sessionStorage.setItem(PKCE_STATE_KEY, JSON.stringify(stored));

  const url = new URL(config.authorize_url);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.client_id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', config.scopes || 'openid profile email');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');

  window.location.assign(url.toString());
}

export async function completeOidcPkceCallback(config: AuthConfig): Promise<string | null> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const oauthError = params.get('error');

  if (oauthError) {
    window.history.replaceState({}, document.title, window.location.pathname);
    throw new Error(`OIDC đăng nhập thất bại: ${oauthError}`);
  }
  if (!code || !returnedState) {
    return null;
  }

  const rawStored = window.sessionStorage.getItem(PKCE_STATE_KEY);
  window.sessionStorage.removeItem(PKCE_STATE_KEY);
  window.history.replaceState({}, document.title, window.location.pathname);

  if (!rawStored) {
    throw new Error('Phiên OIDC PKCE đã hết hạn hoặc không hợp lệ.');
  }
  const stored = JSON.parse(rawStored) as StoredPkceState;
  if (stored.state !== returnedState) {
    throw new Error('OIDC state không khớp (bị chặn chống CSRF).');
  }
  if (!config.token_url || !config.client_id) {
    throw new Error('Máy chủ chưa cung cấp OIDC token_url / client_id.');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.client_id,
    code,
    redirect_uri: stored.redirectUri,
    code_verifier: stored.verifier,
  });

  const res = await fetch(config.token_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const tokenJson = (await res.json()) as {
    access_token?: string;
    id_token?: string;
    error_description?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || `Đổi mã OIDC thất bại (HTTP ${res.status})`
    );
  }
  const token = tokenJson.access_token || tokenJson.id_token;
  if (!token) {
    throw new Error('Phản hồi OIDC không chứa access_token.');
  }
  return token;
}
