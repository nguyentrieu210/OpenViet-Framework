// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f apps/frontend/src/recovery-api.ts.
import type { AuthConfig } from '../types';
import { requireRauthyEmbeddedConfig } from './rauthy-config';

export type RecoveryLink = { userId: string; token: string };
export type PasswordPolicy = {
  length_min: number;
  length_max: number;
  include_lower_case?: number;
  include_upper_case?: number;
  include_digits?: number;
  include_special?: number;
};
export type RecoverySession = RecoveryLink & { csrf: string; policy: PasswordPolicy; baseUrl: string };

const recoveryPathPattern = /^\/auth\/v1\/users\/([A-Za-z0-9]{2,64})\/reset\/([A-Za-z0-9]{64})$/;

export function createRauthyRecoveryClient(config: AuthConfig, brandName = 'OpenViet') {
  const capability = requireRauthyEmbeddedConfig(config);
  const identityUsers = capability.base_url + '/users';

  function recoveryLink(pathname: string): RecoveryLink | null {
    const match = recoveryPathPattern.exec(pathname);
    return match ? { userId: match[1], token: match[2] } : null;
  }

  function validLink(link: RecoveryLink): void {
    if (!link || !/^[A-Za-z0-9]{2,64}$/.test(link.userId) || !/^[A-Za-z0-9]{64}$/.test(link.token)) {
      throw new Error('recovery_session');
    }
  }

  function validSession(session: RecoverySession): void {
    validLink(session);
    if (session.baseUrl !== capability.base_url || typeof session.csrf !== 'string' ||
        !session.csrf || session.csrf.length > 4096) throw new Error('recovery_session');
  }

  async function recoveryRequest(path: string, signal: AbortSignal, options?: {
    method: 'POST' | 'PUT'; body: unknown; csrf: string;
  }): Promise<Response> {
    signal.throwIfAborted();
    const headers = new Headers({ Accept: 'application/json' });
    if (options) {
      headers.set('Content-Type', 'application/json');
      headers.set('X-Pwd-Csrf-Token', options.csrf);
    }
    return fetch(identityUsers + path, {
      signal, headers, method: options?.method, body: options ? JSON.stringify(options.body) : undefined,
      mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  }

  async function openRecovery(link: RecoveryLink, signal: AbortSignal): Promise<RecoverySession> {
    validLink(link);
    const response = await recoveryRequest(`/${link.userId}/reset/${link.token}`, signal);
    if (!response.ok) throw new Error(String(response.status));
    const { csrf_token, password_policy } = await response.json();
    signal.throwIfAborted();
    if (typeof csrf_token !== 'string' || !csrf_token || csrf_token.length > 4096 ||
        !Number.isInteger(password_policy?.length_min) || !Number.isInteger(password_policy?.length_max) ||
        password_policy.length_min < 1 || password_policy.length_max < password_policy.length_min ||
        password_policy.length_max > 65_536) throw new Error('recovery_session');
    return { ...link, csrf: csrf_token, policy: password_policy as PasswordPolicy, baseUrl: capability.base_url };
  }

  async function changePassword(session: RecoverySession, password: string, signal: AbortSignal,
    mfaCode?: string): Promise<'saved' | 'passkey_required'> {
    validSession(session);
    const response = await recoveryRequest(`/${session.userId}/reset`, signal, {
      method: 'PUT', csrf: session.csrf,
      body: { password, magic_link_id: session.token, mfa_code: mfaCode },
    });
    if (response.status === 202) return 'saved';
    if (response.status === 400 && !mfaCode) {
      const error = await response.json().catch(() => null);
      if (error?.message === 'MFA code is missing') return 'passkey_required';
    }
    throw new Error(String(response.status));
  }

  function credentialData(credential: PublicKeyCredential) {
    const { id, rawId, type, response } = credential.toJSON();
    return { id, rawId, type, response, extensions: credential.getClientExtensionResults() };
  }

  async function verifyRecoveryPasskey(session: RecoverySession, signal: AbortSignal): Promise<string> {
    validSession(session);
    if (!window.PublicKeyCredential || !PublicKeyCredential.parseRequestOptionsFromJSON) throw new Error('passkey');
    const start = await recoveryRequest(`/${session.userId}/webauthn/auth/start`, signal, {
      method: 'POST', csrf: session.csrf, body: { purpose: 'PasswordReset' },
    });
    if (!start.ok) throw new Error(String(start.status));
    const { rcr, code } = await start.json();
    const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(rcr.publicKey);
    const credential = await navigator.credentials.get({ publicKey, signal }) as PublicKeyCredential | null;
    signal.throwIfAborted();
    if (!credential) throw new Error('passkey');
    const finish = await recoveryRequest('/webauthn_finish', signal, {
      method: 'POST', csrf: session.csrf, body: { code, data: credentialData(credential) },
    });
    if (finish.status !== 202) throw new Error(String(finish.status));
    const result = await finish.json();
    if (typeof result.code !== 'string' || !/^[A-Za-z0-9]{48}$/.test(result.code)) throw new Error('passkey');
    return result.code;
  }

  async function createRecoveryPasskey(session: RecoverySession, name: string, signal: AbortSignal): Promise<void> {
    validSession(session);
    if (!window.PublicKeyCredential || !PublicKeyCredential.parseCreationOptionsFromJSON) throw new Error('passkey');
    const path = `/${session.userId}/webauthn/register/`;
    const payload = { passkey_name: name, magic_link_id: session.token };
    const start = await recoveryRequest(path + 'start', signal, {
      method: 'POST', csrf: session.csrf, body: { ...payload, allow_rk: true },
    });
    if (!start.ok) throw new Error(String(start.status));
    const options = await start.json();
    // Branding may change the display name; the provider owns RP ID and challenge.
    const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON({
      ...options.publicKey, rp: { ...options.publicKey.rp, name: brandName.trim().slice(0, 64) || 'OpenViet' },
    });
    const credential = await navigator.credentials.create({ publicKey, signal }) as PublicKeyCredential | null;
    signal.throwIfAborted();
    if (!credential) throw new Error('passkey');
    const finish = await recoveryRequest(path + 'finish', signal, {
      method: 'POST', csrf: session.csrf,
      body: { ...payload, allow_rk_hint: true, data: credentialData(credential) },
    });
    if (finish.status !== 201) throw new Error(String(finish.status));
  }

  return { recoveryLink, openRecovery, changePassword, verifyRecoveryPasskey, createRecoveryPasskey };
}

export type RauthyRecoveryClient = ReturnType<typeof createRauthyRecoveryClient>;
