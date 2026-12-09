#!/usr/bin/env node
// Read-only public identity diagnostics. No authorization tokens or secret input.
const argument = process.argv.indexOf('--base-url');
if (argument < 0 || !process.argv[argument + 1]) {
  process.stderr.write('Usage: node tools/identity-diagnostics.mjs --base-url https://app.example.com\n');
  process.exit(2);
}
function safeUrl(value) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.search || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Diagnostic URLs must be HTTPS or exact loopback HTTP, without credentials, query or fragment.');
  }
  return url;
}
async function readJson(url) {
  const response = await fetch(safeUrl(url), { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { Accept: 'application/json', 'User-Agent': 'OpenViet-Identity-Diagnostics' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const reader = response.body.getReader();
  const chunks = []; let length = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    length += value.byteLength;
    if (length > 65_536) { await reader.cancel(); throw new Error('Public metadata exceeds 64 KiB.'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const result = { mode: 'read_only_public_metadata', checks: [], mail_delivery: 'not_tested', google_credentials: 'not_tested' };
const check = (code, state, details) => result.checks.push({ code, state, details });
try {
  const base = safeUrl(process.argv[argument + 1]);
  const config = await readJson(new URL('/api/auth/config', base).href);
  check('framework_pkce_configuration', config.oidc_pkce_enabled ? 'configured' : 'incomplete', { auth_mode: config.auth_mode, client_id: config.client_id, organizations_enabled: config.organizations_enabled === true });
  check('verified_profile', config.profile_lookup_configured ? 'configured' : 'access_token_claims_only', {});
  if (config.issuer) {
    const issuer = safeUrl(config.issuer);
    const discovery = await readJson(issuer.href.replace(/\/$/, '') + '/.well-known/openid-configuration');
    check('issuer_exact_match', discovery.issuer === config.issuer ? 'pass' : 'fail', { configured: config.issuer, discovered: discovery.issuer });
    check('pkce_s256_advertised', discovery.code_challenge_methods_supported?.includes('S256') ? 'pass' : 'fail', {});
    check('browser_endpoint_match', discovery.authorization_endpoint === config.authorize_url && discovery.token_endpoint === config.token_url ? 'pass' : 'fail', {});
    check('provider_verified_email_claim', discovery.claims_supported?.includes('email_verified') ? 'advertised' : 'not_advertised', { userinfo_endpoint: discovery.userinfo_endpoint || null });
    // Rauthy exposes a public minimal provider list; do not query private admin APIs.
    if (issuer.pathname.replace(/\/$/, '').endsWith('/auth/v1')) {
      try {
        const providers = await readJson(issuer.href.replace(/\/$/, '') + '/providers/minimal');
        const safe = Array.isArray(providers) ? providers.map(value => ({ id: value.id, name: value.name })) : [];
        check('public_upstream_providers', safe.length ? 'present' : 'none_visible', safe);
        check('google_button', config.google_provider_id ? 'configured' : 'disabled', { configured_provider_id: config.google_provider_id || null, visible_match: !!config.google_provider_id && safe.some(value => value.id === config.google_provider_id) });
      } catch (error) { check('public_upstream_providers', 'unavailable', { message: error.message }); }
    }
  }
} catch (error) {
  check('diagnostic_request', 'failed', { message: error.message });
  process.exitCode = 1;
}
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
