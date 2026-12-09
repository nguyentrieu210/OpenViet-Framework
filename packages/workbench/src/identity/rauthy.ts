// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f apps/frontend/src/account-api.ts.
import type { AuthConfig } from '../types';
import { cancelOidcTransaction, completeOidcPkceRedirect, prepareOidcPkceLogin, type OidcSession } from '../oidc';
import { canUseSameOriginRauthy, configuredRauthyAction, RAUTHY_GOOGLE_FLOW_KEY, requireRauthyEmbeddedConfig } from './rauthy-config';
import { finishGooglePopup, googleInPopup, type GooglePopupResult } from './rauthy-google-popup';

export { canUseEmbeddedRauthy, canUseSameOriginRauthy, getRauthyEmbeddedConfig } from './rauthy-config';

export type LoginMfa = {
  csrf: string;
  appState: string;
  passkey: string | null;
  otp: { id: string; kind: 'email' | 'phone' | 'time'; login: string }[];
  issuer: string;
  clientId: string;
  createdAt: number;
};
export type RauthySignInResult = { mfa: LoginMfa } | { session: OidcSession };

type GoogleTransaction = {
  verifier: string;
  token: string;
  csrf: string;
  upstreamState: string;
  appState: string;
  channelName: string;
  issuer: string;
  clientId: string;
  baseUrl: string;
  createdAt: number;
};

function requireOk(response: Response): void {
  if (!response.ok) throw new Error(String(response.status));
}

function requireString(value: unknown, code: string, max = 4096): string {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error(code);
  return value;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function validMfa(flow: LoginMfa, config: AuthConfig): void {
  if (!flow || flow.issuer !== config.issuer || flow.clientId !== config.client_id ||
      !/^[A-Za-z0-9_-]{32}$/.test(flow.appState) || !Number.isFinite(flow.createdAt) ||
      Date.now() - flow.createdAt > 600_000 || flow.createdAt > Date.now() + 30_000 ||
      !Array.isArray(flow.otp) || flow.otp.length > 32) throw new Error('additional');
  requireString(flow.csrf, 'additional');
  if (flow.passkey !== null) requireString(flow.passkey, 'additional');
  for (const item of flow.otp) {
    if (!['email', 'phone', 'time'].includes(item.kind)) throw new Error('additional');
    requireString(item.id, 'additional');
    requireString(item.login, 'additional');
  }
  if (!flow.passkey && !flow.otp.length) throw new Error('additional');
}

async function post(base: string, path: string, data: unknown, signal: AbortSignal, csrf?: string): Promise<Response> {
  signal.throwIfAborted();
  const headers = new Headers({ Accept: 'application/json' });
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  if (csrf) headers.set('X-CSRF-TOKEN', csrf);
  return fetch(base + path, {
    method: 'POST', signal, headers, body: JSON.stringify(data),
    credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'no-referrer',
  });
}

async function readLoginMfa(response: Response, appState: string, csrf: string, config: AuthConfig): Promise<LoginMfa> {
  const methods: { code?: unknown; active_otps?: { otp_id?: unknown; otp_kind?: unknown }[] }[] = await response.json();
  if (!Array.isArray(methods) || methods.length > 32) throw new Error('additional');
  const passkey = methods.find(method => typeof method?.code === 'string' && !method.active_otps)?.code;
  const otp: LoginMfa['otp'] = [];
  for (const method of methods) {
    if (!Array.isArray(method?.active_otps) || typeof method.code !== 'string') continue;
    for (const item of method.active_otps) {
      if (typeof item?.otp_id !== 'string') continue;
      const kind = item.otp_kind;
      if (kind === 'email' || kind === 'phone' || kind === 'time') otp.push({ id: item.otp_id, kind, login: method.code });
    }
  }
  const result: LoginMfa = {
    csrf: response.headers.get('X-CSRF-TOKEN') || csrf, appState,
    passkey: typeof passkey === 'string' ? passkey : null, otp,
    issuer: config.issuer!, clientId: config.client_id!, createdAt: Date.now(),
  };
  validMfa(result, config);
  return result;
}

export function createRauthyClient(config: AuthConfig, returnTo = '/apps') {
  const capability = requireRauthyEmbeddedConfig(config);
  const identity = capability.base_url;
  const callbackPath = '/auth/callback';
  const callbackUri = window.location.origin + callbackPath;
  const googleReturnPath = identity + '/providers/callback';
  const registrationEnabled = configuredRauthyAction(config.registration_url, identity, '/users/register');
  const recoveryEnabled = configuredRauthyAction(config.password_reset_url, identity, '/users/password_reset');

  async function proof(signal: AbortSignal): Promise<string> {
    const challenge = await post(identity, '/pow', undefined, signal);
    requireOk(challenge);
    const input = requireString(await challenge.text(), 'challenge', 65_536);
    signal.throwIfAborted();
    const worker = new Worker(capability.pow_worker_url, { type: 'module' });
    let abort = () => {};
    let timer = 0;
    try {
      return await new Promise<string>((resolve, reject) => {
        abort = () => reject(new DOMException('Cancelled', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true });
        timer = window.setTimeout(() => reject(new Error('challenge')), 45_000);
        worker.onerror = () => reject(new Error('challenge'));
        worker.onmessage = ({ data }: MessageEvent<unknown>) => {
          if (typeof data === 'string' && data.length > 0 && data.length <= 16_384) resolve(data);
          else reject(new Error('challenge'));
        };
        worker.postMessage(input);
      });
    } finally {
      worker.terminate();
      window.clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }

  async function transaction(signal: AbortSignal, cancellationSignal = signal) {
    const prepared = await prepareOidcPkceLogin(config, { returnTo, redirectPath: callbackPath }, signal);
    const cancel = () => cancelOidcTransaction(prepared.state);
    cancellationSignal.addEventListener('abort', cancel, { once: true });
    try {
      const target = new URL(prepared.authorizeUrl);
      target.searchParams.set('prompt', 'login');
      const page = await fetch(target, {
        signal, headers: { Accept: 'text/html' }, cache: 'no-store',
        credentials: 'same-origin', mode: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer',
      });
      requireOk(page);
      const url = new URL(page.url || target.href);
      const param = url.searchParams;
      if (url.origin !== location.origin || url.pathname !== '/auth/v1/oidc/authorize' ||
          param.get('client_id') !== config.client_id || param.get('redirect_uri') !== callbackUri ||
          param.get('code_challenge_method') !== 'S256' || param.get('state') !== prepared.state ||
          param.get('nonce') !== target.searchParams.get('nonce') ||
          param.get('code_challenge') !== target.searchParams.get('code_challenge')) throw new Error('transaction');
      const pageData = new DOMParser().parseFromString(await page.text(), 'text/html');
      const csrf = requireString(pageData.querySelector<HTMLTemplateElement>('#tpl_csrf_token')?.content.textContent?.trim(), 'transaction');
      signal.throwIfAborted();
      return { param, csrf, appState: prepared.state };
    } catch (error) {
      cancel();
      cancellationSignal.removeEventListener('abort', cancel);
      throw error;
    }
  }

  async function completeSignIn(destination: unknown, expectedState: string, signal: AbortSignal): Promise<OidcSession> {
    const raw = requireString(destination, 'callback', 16_384);
    const callback = new URL(raw, location.origin);
    if (callback.origin !== location.origin || callback.pathname !== callbackPath || callback.hash ||
        callback.username || callback.password || callback.searchParams.getAll('code').length !== 1 ||
        !callback.searchParams.get('code') || callback.searchParams.getAll('state').length !== 1 ||
        callback.searchParams.get('state') !== expectedState) throw new Error('callback');
    return completeOidcPkceRedirect(config, callback.href, signal);
  }

  async function usePasskey(purpose: 'Discover' | { Login: string }, csrf: string, signal: AbortSignal) {
    if (!window.PublicKeyCredential || !PublicKeyCredential.parseRequestOptionsFromJSON) throw new Error('passkey');
    const start = await post(identity, '/users/webauthn_start', { purpose }, signal, csrf);
    requireOk(start);
    const options = await start.json();
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options.rcr.publicKey);
    const credential = await navigator.credentials.get({ publicKey, signal }) as PublicKeyCredential | null;
    signal.throwIfAborted();
    if (!credential) throw new Error('passkey');
    const assertion = credential.toJSON();
    const finish = await post(identity, '/users/webauthn_finish', {
      code: options.code, data: { id: assertion.id, rawId: assertion.rawId, type: assertion.type,
        response: assertion.response, extensions: credential.getClientExtensionResults() },
    }, signal, csrf);
    if (finish.status !== 202) throw new Error(finish.ok ? 'additional' : String(finish.status));
    return finish.json() as Promise<{ loc?: unknown; resident_key_token?: unknown }>;
  }

  async function signIn(email: string, password: string | null, signal: AbortSignal,
    readyProof?: Promise<string | null>): Promise<RauthySignInResult> {
    signal.throwIfAborted();
    const operation = new AbortController();
    const abort = () => operation.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const discoverPasskey = password === null && !email;
    let activeState: string | undefined;
    const prepared = transaction(operation.signal, signal).then(value => { activeState = value.appState; return value; });
    try {
      const [{ param, csrf, appState }, preparedProof] = await Promise.all([
        prepared, discoverPasskey ? null : readyProof ?? proof(operation.signal),
      ]);
      let resident: string | undefined;
      if (discoverPasskey) {
        const result = await usePasskey('Discover', csrf, operation.signal);
        resident = requireString(result.resident_key_token, 'passkey');
      }
      const grant = await post(identity, '/oidc/authorize', {
        email: email || undefined, password: password ?? undefined, resident_key_token: resident,
        client_id: config.client_id, redirect_uri: callbackUri, state: appState,
        nonce: param.get('nonce'), code_challenge: param.get('code_challenge'), code_challenge_method: 'S256',
        scopes: param.get('scope')?.split(' '), pow: preparedProof ?? await proof(operation.signal),
      }, operation.signal, csrf);
      if (grant.status === 200) return { mfa: await readLoginMfa(grant, appState, csrf, config) };
      if (grant.status !== 202) throw new Error(String(grant.status));
      return { session: await completeSignIn(grant.headers.get('Location'), appState, signal) };
    } catch (error) {
      operation.abort();
      if (activeState) cancelOidcTransaction(activeState);
      else void prepared.then(value => cancelOidcTransaction(value.appState)).catch(() => {});
      throw error;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async function sendAccountEmail(email: string, name: string | null, signal: AbortSignal): Promise<void> {
    if (name === null ? !recoveryEnabled : !registrationEnabled) throw new Error('action_unavailable');
    const common = { email, pow: await proof(signal), redirect_uri: location.origin + '/login' };
    const response = name === null
      ? await post(identity, '/users/request_reset', common, signal)
      : await post(identity, '/users/register', { ...common, given_name: name,
        user_values: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } }, signal);
    requireOk(response);
  }

  async function googleProvider(signal: AbortSignal): Promise<string | null> {
    const response = await fetch(identity + '/providers/minimal', {
      signal, credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    });
    requireOk(response);
    const providers: unknown = await response.json();
    if (!Array.isArray(providers)) throw new Error('providers');
    const google = providers.find(provider => typeof provider?.name === 'string' &&
      provider.name.trim().toLowerCase() === 'google' && !provider.hide_login && typeof provider.id === 'string');
    return google?.id || null;
  }

  async function signInGoogle(providerId: string, signal: AbortSignal): Promise<RauthySignInResult> {
    let state: string | undefined;
    try {
      const result = await googleInPopup(async (popup, channelName, operationSignal) => {
        const prepared = transaction(operationSignal, signal).then(value => { state = value.appState; return value; });
        const [{ param, csrf, appState }, pow] = await Promise.all([prepared, proof(operationSignal)]);
        const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        const grant = await post(identity, '/providers/login', {
          client_id: config.client_id, redirect_uri: callbackUri, state: appState,
          nonce: param.get('nonce'), code_challenge: param.get('code_challenge'), code_challenge_method: 'S256',
          scopes: param.get('scope')?.split(' '), provider_id: providerId,
          pkce_challenge: base64url(new Uint8Array(digest)), pow,
        }, operationSignal, csrf);
        if (grant.status !== 202) throw new Error(String(grant.status));
        const destination = new URL(grant.headers.get('Location') || '', location.origin);
        const upstreamState = destination.searchParams.get('state');
        if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth' ||
            !upstreamState || destination.searchParams.get('redirect_uri') !== googleReturnPath) throw new Error('google_redirect');
        const token = requireString(await grant.text(), 'google_token');
        operationSignal.throwIfAborted();
        if (popup.closed) throw new Error('google_cancelled');
        const flow: GoogleTransaction = { verifier, token, upstreamState, appState, csrf, channelName,
          issuer: config.issuer!, clientId: config.client_id!, baseUrl: identity, createdAt: Date.now() };
        popup.sessionStorage.setItem(RAUTHY_GOOGLE_FLOW_KEY, JSON.stringify(flow));
        popup.location.replace(destination.href);
      }, signal);
      if (!state) throw new Error('google_expired');
      if (result.kind === 'mfa') {
        validMfa(result.mfa, config);
        if (result.mfa.appState !== state) throw new Error('callback');
        return { mfa: result.mfa };
      }
      if (result.appState !== state) throw new Error('callback');
      return { session: await completeSignIn(result.location, state, signal) };
    } catch (error) {
      if (state) cancelOidcTransaction(state);
      throw error;
    }
  }

  function cancelLogin(flow: LoginMfa): void {
    if (flow?.issuer === config.issuer && flow.clientId === config.client_id &&
        typeof flow.appState === 'string') cancelOidcTransaction(flow.appState);
  }

  function bindMfaCancellation(flow: LoginMfa, signal: AbortSignal): void {
    validMfa(flow, config);
    if (signal.aborted) {
      cancelLogin(flow);
      signal.throwIfAborted();
    }
    signal.addEventListener('abort', () => cancelLogin(flow), { once: true });
  }

  async function finishLoginPasskey(flow: LoginMfa, signal: AbortSignal): Promise<OidcSession> {
    bindMfaCancellation(flow, signal);
    if (!flow.passkey) throw new Error('additional');
    const result = await usePasskey({ Login: flow.passkey }, flow.csrf, signal);
    return completeSignIn(result.loc, flow.appState, signal);
  }

  async function startLoginOtp(method: LoginMfa['otp'][number], flow: LoginMfa, signal: AbortSignal): Promise<string> {
    bindMfaCancellation(flow, signal);
    if (!flow.otp.some(item => item.id === method.id && item.login === method.login && item.kind === method.kind)) throw new Error('additional');
    const response = await post(identity, '/users/otp_start', { otp_id: method.id, purpose: { Login: method.login } }, signal, flow.csrf);
    requireOk(response);
    const data = await response.json();
    return requireString(data.code, 'additional');
  }

  async function finishLoginOtp(attempt: string, otp: string, flow: LoginMfa, signal: AbortSignal): Promise<OidcSession> {
    bindMfaCancellation(flow, signal);
    const response = await post(identity, '/users/otp_finish', { code: attempt, otp_code: otp }, signal, flow.csrf);
    if (response.status !== 202) throw new Error(String(response.status));
    const data = await response.json();
    return completeSignIn(data.loc, flow.appState, signal);
  }

  return { registrationEnabled, recoveryEnabled, preparePasswordProof: proof, signIn, sendAccountEmail,
    googleProvider, signInGoogle, finishLoginPasskey, startLoginOtp, finishLoginOtp, cancelLogin };
}

export type RauthyClient = ReturnType<typeof createRauthyClient>;

/** Preserve Google flows started by the provider's own account or authorization screens. */
function resumeProviderGoogleCallback(): boolean {
  try {
    if (sessionStorage.getItem(RAUTHY_GOOGLE_FLOW_KEY) !== null) return false;
    const providerToken = localStorage.getItem('provider_token');
    const verifier = localStorage.getItem('pkce_verifier_upstream');
    const entry = sessionStorage.getItem('provider_login_page');
    if (!providerToken || providerToken.length > 16_384 || !verifier || verifier.length > 1024 || !entry) return false;
    const source = new URL(entry, location.origin);
    if (source.origin !== location.origin || source.username || source.password ||
        !['/auth/v1/account', '/auth/v1/oidc/authorize', '/auth/v1/users/register'].includes(source.pathname)) return false;
    const callback = new URL(location.href);
    const params = callback.searchParams;
    if (callback.pathname !== '/auth/v1/providers/callback' || callback.hash || params.has('ovf_provider_ui') ||
        params.getAll('state').length !== 1 || !params.get('state') || params.get('state')!.length > 4096) return false;
    const code = params.getAll('code');
    const error = params.getAll('error');
    if (!((code.length === 1 && code[0] && code[0].length <= 4096 && error.length === 0) ||
          (error.length === 1 && error[0] && error[0].length <= 4096 && code.length === 0))) return false;
    // The ingress sends only this marked GET back to Rauthy. Storage secrets never enter the URL.
    params.set('ovf_provider_ui', 'legacy');
    window.location.replace(callback.href);
    return true;
  } catch {
    return false;
  }
}

/** The popup relays only an authorization response/MFA challenge; tokens stay in its parent. */
export async function finishRauthyGoogleReturn(config: AuthConfig, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (canUseSameOriginRauthy(config) && resumeProviderGoogleCallback()) return;
  const capability = requireRauthyEmbeddedConfig(config);
  let flow: GoogleTransaction;
  try {
    flow = JSON.parse(sessionStorage.getItem(RAUTHY_GOOGLE_FLOW_KEY) || 'null') as GoogleTransaction;
    if (!flow || flow.baseUrl !== capability.base_url || flow.issuer !== config.issuer || flow.clientId !== config.client_id ||
        !Number.isFinite(flow.createdAt) || Date.now() - flow.createdAt > 300_000 || flow.createdAt > Date.now() + 30_000 ||
        !/^openviet-google-[0-9a-f-]{36}$/.test(flow.channelName) || !/^[A-Za-z0-9_-]{32}$/.test(flow.appState) ||
        !/^[A-Za-z0-9_-]{43,128}$/.test(flow.verifier)) throw new Error();
    requireString(flow.csrf, 'google_expired');
    requireString(flow.token, 'google_expired');
    requireString(flow.upstreamState, 'google_expired');
  } catch {
    sessionStorage.removeItem(RAUTHY_GOOGLE_FLOW_KEY);
    throw new Error('google_expired');
  }
  const url = new URL(location.href);
  const params = url.searchParams;
  if (url.origin !== location.origin || url.pathname !== '/auth/v1/providers/callback') throw new Error('google_expired');
  history.replaceState(null, '', url.pathname);
  sessionStorage.removeItem(RAUTHY_GOOGLE_FLOW_KEY);
  try {
    if (params.getAll('state').length !== 1 || params.get('state') !== flow.upstreamState) throw new Error('google_expired');
    if (params.get('error') === 'access_denied') throw new Error('google_cancelled');
    if (params.has('error') || params.getAll('code').length !== 1 || !params.get('code')) throw new Error('google_failed');
    const response = await post(capability.base_url, '/providers/callback', {
      state: flow.upstreamState, code: params.get('code'), pkce_verifier: flow.verifier, xsrf_token: flow.token,
    }, signal, flow.csrf);
    let result: GooglePopupResult;
    if (response.status === 202) {
      const destination = requireString(response.headers.get('Location'), 'callback', 16_384);
      const callback = new URL(destination, location.origin);
      if (callback.origin !== location.origin || callback.pathname !== '/auth/callback' || callback.hash ||
          callback.searchParams.getAll('state').length !== 1 || callback.searchParams.get('state') !== flow.appState ||
          callback.searchParams.getAll('code').length !== 1 || !callback.searchParams.get('code')) throw new Error('callback');
      result = { kind: 'authorization', location: callback.href, appState: flow.appState };
    } else if (response.status === 200) {
      result = { kind: 'mfa', mfa: await readLoginMfa(response, flow.appState, flow.csrf, config) };
    } else throw new Error(String(response.status));
    signal.throwIfAborted();
    finishGooglePopup(flow.channelName, result);
  } catch (error) {
    if (!signal.aborted) finishGooglePopup(flow.channelName, { error: error instanceof Error ? error.message : 'google_failed' });
    throw error;
  }
}
