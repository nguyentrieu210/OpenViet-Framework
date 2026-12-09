// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f; see THIRD_PARTY_NOTICES.md.
import type { AuthConfig, RauthyEmbeddedConfig } from '../types';
import { safeIdentityUrl } from './navigation';

export const RAUTHY_GOOGLE_FLOW_KEY = 'ovf:rauthy:google';
const PINNED_WORKER = '/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js';

/** Hosted provider callbacks remain usable when the optional embedded adapter is disabled. */
export function canUseSameOriginRauthy(config: AuthConfig | null | undefined): boolean {
  if (!config?.oidc_pkce_enabled || config.auth_mode !== 'oidc_jwks' || !config.client_id) return false;
  try {
    const issuer = new URL(safeIdentityUrl(config.issuer) || '');
    const authorize = new URL(safeIdentityUrl(config.authorize_url) || '');
    const token = new URL(safeIdentityUrl(config.token_url) || '');
    return [issuer, authorize, token].every(url => url.origin === window.location.origin && !url.search && !url.hash) &&
      ['/auth/v1', '/auth/v1/'].includes(issuer.pathname) && authorize.pathname === '/auth/v1/oidc/authorize' &&
      token.pathname === '/auth/v1/oidc/token';
  } catch {
    return false;
  }
}

/** Internal Rauthy APIs are enabled only by a version-pinned server capability. */
export function getRauthyEmbeddedConfig(config: AuthConfig | null | undefined): RauthyEmbeddedConfig | null {
  const capability = config?.rauthy_embedded;
  if (!config?.oidc_pkce_enabled || config.auth_mode !== 'oidc_jwks' ||
      !config.client_id || !capability || capability.version !== '0.38') return null;
  try {
    const base = new URL(safeIdentityUrl(capability.base_url) || '');
    const issuer = new URL(safeIdentityUrl(config.issuer) || '');
    const authorize = new URL(safeIdentityUrl(config.authorize_url) || '');
    const token = new URL(safeIdentityUrl(config.token_url) || '');
    const worker = new URL(safeIdentityUrl(capability.pow_worker_url) || '');
    const expected = window.location.origin;
    if ([base, issuer, authorize, token, worker].some(url => url.origin !== expected || url.search || url.hash) ||
        !['/auth/v1', '/auth/v1/'].includes(base.pathname) ||
        !['/auth/v1', '/auth/v1/'].includes(issuer.pathname) ||
        authorize.pathname !== '/auth/v1/oidc/authorize' || token.pathname !== '/auth/v1/oidc/token' ||
        worker.pathname !== PINNED_WORKER) return null;
    return { version: '0.38', base_url: expected + '/auth/v1', pow_worker_url: worker.toString() };
  } catch {
    return null;
  }
}

export function canUseEmbeddedRauthy(config: AuthConfig | null | undefined): boolean {
  return getRauthyEmbeddedConfig(config) !== null;
}

export function requireRauthyEmbeddedConfig(config: AuthConfig): RauthyEmbeddedConfig {
  const capability = getRauthyEmbeddedConfig(config);
  if (!capability) throw new Error('embedded_unavailable');
  return capability;
}

export function configuredRauthyAction(configured: string | null | undefined, base: string, path: string): boolean {
  const safe = safeIdentityUrl(configured);
  if (!safe) return false;
  const url = new URL(safe);
  return url.href === base + path;
}
