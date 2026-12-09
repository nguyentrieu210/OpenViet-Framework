import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
const workbenchRequire = createRequire(new URL('../packages/workbench/package.json', import.meta.url));
const ts = workbenchRequire('typescript');
const base = fileURLToPath(new URL('../packages/workbench/src/', import.meta.url));
const origin = 'https://framework.example.test';
const location = new URL(origin + '/login');
const storage = () => { const map = new Map(); return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), clear: () => map.clear() }; };
const sessionStorage = storage();
const localStorage = storage();
const records = [];
let mode = 'password';
let state = '';
let postedChallenge = '';
let assignments = 0;
let closed = false;
const messages = [];
const channels = new Map();
class FakeChannel {
    constructor(name) { this.name = name; this.onmessage = null; const list = channels.get(name) || []; list.push(this); channels.set(name, list); }
    postMessage(data) { messages.push(data); for (const peer of channels.get(this.name) || [])
        if (peer !== this)
            queueMicrotask(() => peer.onmessage?.({ data })); }
    close() { channels.set(this.name, (channels.get(this.name) || []).filter(c => c !== this)); }
}
class FakeWorker {
    postMessage(input) { assert.equal(input, 'challenge'); queueMicrotask(() => this.onmessage?.({ data: 'solved-proof' })); }
    terminate() { }
}
const window = { location, sessionStorage, setTimeout, clearTimeout, setInterval, clearInterval, BroadcastChannel: FakeChannel,
    open() {
        const popup = { closed: false, document: {}, sessionStorage: storage(), close() { this.closed = true; }, location: { replace(url) {
                    assert.equal(new URL(url).origin, 'https://accounts.google.com');
                    const flow = JSON.parse(popup.sessionStorage.getItem('ovf:rauthy:google'));
                    queueMicrotask(() => { const ch = new FakeChannel(flow.channelName); ch.postMessage({ type: 'openviet-google-result', result: { kind: 'authorization', location: origin + '/auth/callback?code=google-code&state=' + flow.appState, appState: flow.appState } }); ch.close(); });
                } } };
        return popup;
    },
    close() { closed = true; }, dispatchEvent() { },
};
location.assign = () => { assignments++; };
location.replace = url => { assignments++; location.href = url; };
const config = { auth_mode: 'oidc_jwks', oidc_pkce_enabled: true, issuer: origin + '/auth/v1/', client_id: 'ovf-web', authorize_url: origin + '/auth/v1/oidc/authorize', token_url: origin + '/auth/v1/oidc/token', scopes: 'openid profile email ovf_access', registration_url: origin + '/auth/v1/users/register', password_reset_url: origin + '/auth/v1/users/password_reset', rauthy_embedded: { version: '0.38', base_url: origin + '/auth/v1/', pow_worker_url: origin + '/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js' } };
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
async function request(input, options = {}) {
    const url = new URL(String(input), origin);
    const method = options.method || 'GET';
    const headers = new Headers(options.headers);
    records.push({ url: url.href, method, options, headers });
    options.signal?.throwIfAborted();
    if (url.pathname === '/auth/v1/pow')
        return new Response('challenge');
    if (url.pathname === '/auth/v1/oidc/authorize' && method === 'GET')
        return new Response('<template id="tpl_csrf_token">csrf</template>');
    if (url.pathname === '/auth/v1/oidc/authorize' && method === 'POST') {
        const data = JSON.parse(options.body);
        state = data.state;
        postedChallenge = data.code_challenge;
        assert.equal(data.client_id, 'ovf-web');
        assert.equal(data.redirect_uri, origin + '/auth/callback');
        assert.equal(data.code_challenge_method, 'S256');
        assert.equal(data.pow, 'solved-proof');
        assert.equal(headers.get('X-CSRF-TOKEN'), 'csrf');
        if (mode === 'mfa')
            return json([{ code: 'login-code', active_otps: [{ otp_id: 'otp-1', otp_kind: 'email' }] }], 200, { 'X-CSRF-TOKEN': 'mfa-csrf' });
        if (mode === 'bad-callback')
            return new Response(null, { status: 202, headers: { Location: 'https://evil.example/auth/callback?code=bad&state=' + state } });
        return new Response(null, { status: 202, headers: { Location: origin + '/auth/callback?code=password-code&state=' + state } });
    }
    if (url.pathname === '/auth/v1/oidc/token') {
        const data = new URLSearchParams(options.body);
        assert.equal(data.get('client_id'), 'ovf-web');
        assert.equal(data.get('redirect_uri'), origin + '/auth/callback');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
        const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(data.get('code_verifier')));
        if (data.get('code') !== 'google-code')
            assert.equal(Buffer.from(digest).toString('base64url'), postedChallenge);
        return json({ access_token: 'framework-access-token', id_token: 'logout-only-token', expires_in: 300, token_type: 'Bearer' });
    }
    if (url.pathname === '/auth/v1/users/otp_start') {
        assert.equal(headers.get('X-CSRF-TOKEN'), 'mfa-csrf');
        return json({ code: 'otp-attempt' });
    }
    if (url.pathname === '/auth/v1/users/otp_finish')
        return json({ loc: origin + '/auth/callback?code=otp-code&state=' + state }, 202);
    if (url.pathname === '/auth/v1/users/register' || url.pathname === '/auth/v1/users/request_reset') {
        assert.equal(JSON.parse(options.body).redirect_uri, origin + '/login');
        return new Response(null, { status: 201 });
    }
    if (url.pathname === '/auth/v1/providers/minimal')
        return json([{ id: 'google', name: 'Google', hide_login: false }]);
    if (url.pathname === '/auth/v1/providers/login')
        return new Response('upstream-csrf-token', { status: 202, headers: { Location: 'https://accounts.google.com/o/oauth2/v2/auth?state=upstream-state&redirect_uri=' + encodeURIComponent(origin + '/auth/v1/providers/callback') } });
    if (url.pathname === '/auth/v1/providers/callback')
        return new Response(null, { status: 202, headers: { Location: origin + '/auth/callback?code=google-code&state=' + state } });
    if (/^\/auth\/v1\/users\/ab12\/reset\/[A-Za-z0-9]{64}$/.test(url.pathname)) {
        assert.equal(headers.get('Accept'), 'application/json');
        return json({ csrf_token: 'recovery-csrf', password_policy: { length_min: 8, length_max: 128 } });
    }
    if (url.pathname === '/auth/v1/users/ab12/reset') {
        assert.equal(headers.get('X-Pwd-Csrf-Token'), 'recovery-csrf');
        return new Response(null, { status: 202 });
    }
    throw new Error('Unexpected ' + method + ' ' + url.href);
}
const globals = { window, location, sessionStorage, localStorage, history: { replaceState(_a, _b, url) { location.href = new URL(url, origin).href; } }, navigator: {}, crypto: webcrypto, TextEncoder, URL, URLSearchParams, Headers, Response, Request, AbortController, DOMException, Event, Worker: FakeWorker, BroadcastChannel: FakeChannel, fetch: (...args) => request(...args), btoa, atob, console, queueMicrotask, setTimeout, clearTimeout, DOMParser: class {
        parseFromString(html) { return { querySelector() { return html.includes('tpl_csrf_token') ? { content: { textContent: 'csrf' } } : null; } }; }
    } };
const modules = new Map();
function load(file) { file = path.resolve(file); if (modules.has(file))
    return modules.get(file).exports; const source = fs.readFileSync(file, 'utf8'); const output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, reportDiagnostics: true }); assert.equal(output.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length || 0, 0); const module = { exports: {} }; modules.set(file, module); const localRequire = (id) => { if (id === 'react')
    return {}; if (id.startsWith('.')) {
    let target = path.resolve(path.dirname(file), id);
    if (!path.extname(target))
        target += '.ts';
    return load(target);
} throw new Error(id); }; vm.runInNewContext('(function(require,module,exports){' + output.outputText + '\n})', globals, { filename: file })(localRequire, module, module.exports); return module.exports; }
test('embedded Rauthy enforces capability, PKCE, MFA, provider callbacks and recovery boundaries', async () => {
    const auth = load(base + '/identity/rauthy.ts');
    const oidc = load(base + '/oidc.ts');
    const recover = load(base + '/identity/rauthy-recovery.ts');
    assert.equal(auth.canUseEmbeddedRauthy(config), true);
    assert.equal(auth.canUseSameOriginRauthy({ ...config, rauthy_embedded: null }), true);
    assert.equal(auth.canUseSameOriginRauthy({ ...config, issuer: 'https://evil.example/auth/v1/' }), false);
    for (const patch of [null, { ...config, rauthy_embedded: null }, { ...config, token_url: 'https://evil.example/oidc/token' }, { ...config, rauthy_embedded: { ...config.rauthy_embedded, pow_worker_url: origin + '/evil.js' } }, { ...config, issuer: origin + '/wrong' }])
        assert.equal(auth.canUseEmbeddedRauthy(patch), false);
    const client = auth.createRauthyClient(config, '/app?app=erp');
    let result = await client.signIn('user@example.test', 'password', new AbortController().signal);
    assert.equal(result.session.token, 'framework-access-token');
    assert.equal(result.session.idToken, 'logout-only-token');
    assert.equal(result.session.returnTo, '/app?app=erp');
    assert.equal(assignments, 0);
    assert.equal(sessionStorage.getItem('ovf:oidc:pkce'), null);
    mode = 'bad-callback';
    await assert.rejects(client.signIn('user@example.test', 'password', new AbortController().signal), /callback/);
    assert.equal(sessionStorage.getItem('ovf:oidc:pkce'), null);
    mode = 'mfa';
    result = await client.signIn('user@example.test', 'password', new AbortController().signal);
    assert.equal(result.mfa.otp.length, 1);
    const attempt = await client.startLoginOtp(result.mfa.otp[0], result.mfa, new AbortController().signal);
    const session = await client.finishLoginOtp(attempt, '123456', result.mfa, new AbortController().signal);
    assert.equal(session.token, 'framework-access-token');
    const cancelledMfa = await client.signIn('user@example.test', 'password', new AbortController().signal);
    client.cancelLogin(cancelledMfa.mfa);
    assert.equal(sessionStorage.getItem('ovf:oidc:pkce'), null);
    const beforeCancelledMfa = records.filter(record => record.url.endsWith('/oidc/token')).length;
    await assert.rejects(client.finishLoginOtp('old-attempt', '123456', cancelledMfa.mfa, new AbortController().signal), /hết hạn/);
    assert.equal(records.filter(record => record.url.endsWith('/oidc/token')).length, beforeCancelledMfa);

    await client.sendAccountEmail('user@example.test', 'User', new AbortController().signal);
    await client.sendAccountEmail('user@example.test', null, new AbortController().signal);
    const disabled = auth.createRauthyClient({ ...config, registration_url: null });
    await assert.rejects(disabled.sendAccountEmail('x', 'name', new AbortController().signal), /action_unavailable/);
    mode = 'password';
    assert.equal(await client.googleProvider(new AbortController().signal), 'google');
    result = await client.signInGoogle('google', new AbortController().signal);
    assert.equal(result.session.token, 'framework-access-token');
    const tx = await oidc.prepareOidcPkceLogin(config, { returnTo: 'https://evil.example', redirectPath: '/auth/callback' });
    await assert.rejects(oidc.completeOidcPkceRedirect(config, origin + '/auth/callback?code=x&state=wrong'), /phiên/);
    assert.ok(sessionStorage.getItem('ovf:oidc:pkce'));
    oidc.cancelOidcTransaction(tx.state);
    assert.equal(sessionStorage.getItem('ovf:oidc:pkce'), null);
    const controller = new AbortController();
    controller.abort();
    const before = records.length;
    await assert.rejects(client.signIn('x', 'y', controller.signal), error => error.name === 'AbortError');
    assert.equal(records.length, before);
    await assert.rejects(client.signIn('user@example.test', 'password', new AbortController().signal,
        Promise.reject(new Error('proof-failed'))), /proof-failed/);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(sessionStorage.getItem('ovf:oidc:pkce'), null, 'failed proof cancels pending transaction preparation');

    state = 'A'.repeat(32);
    sessionStorage.setItem('ovf:rauthy:google', JSON.stringify({ verifier: 'V'.repeat(43), token: 'csrf-upstream', csrf: 'csrf', upstreamState: 'google-state', appState: state, channelName: 'openviet-google-00000000-0000-0000-0000-000000000000', issuer: config.issuer, clientId: config.client_id, baseUrl: origin + '/auth/v1', createdAt: Date.now() }));
    location.href = origin + '/auth/v1/providers/callback?code=upstream-code&state=google-state';
    const priorTokens = records.filter(r => r.url.endsWith('/oidc/token')).length;
    await auth.finishRauthyGoogleReturn(config, new AbortController().signal);
    assert.equal(records.filter(r => r.url.endsWith('/oidc/token')).length, priorTokens);
    assert.equal(sessionStorage.getItem('ovf:rauthy:google'), null);
    assert.equal(location.search, '');
    assert.equal(closed, true);
    assert.equal(messages.at(-1).result.kind, 'authorization');
    assert.ok(!JSON.stringify(messages.at(-1)).includes('framework-access-token'));
    const recovery = recover.createRauthyRecoveryClient(config);
    const link = recovery.recoveryLink('/auth/v1/users/ab12/reset/' + 't'.repeat(64));
    assert.ok(link);
    assert.equal(recovery.recoveryLink('/auth/v1/users/../reset/' + 't'.repeat(64)), null);
    const recoverySession = await recovery.openRecovery(link, new AbortController().signal);
    assert.equal(await recovery.changePassword(recoverySession, 'newpassword', new AbortController().signal), 'saved');
    // The ingress must preserve stock Google account-linking callbacks as well as custom flows.
    sessionStorage.clear();
    localStorage.clear();
    localStorage.setItem('provider_token', 'stock-provider-secret');
    localStorage.setItem('pkce_verifier_upstream', 'stock-pkce-secret');
    sessionStorage.setItem('provider_login_page', origin + '/auth/v1/account');
    location.href = origin + '/auth/v1/providers/callback?code=stock-code&state=stock-state';
    const beforeLegacy = records.length;
    const beforeNavigation = assignments;
    await auth.finishRauthyGoogleReturn({ ...config, rauthy_embedded: null }, new AbortController().signal);
    assert.equal(assignments, beforeNavigation + 1);
    assert.equal(records.length, beforeLegacy);
    assert.equal(location.searchParams.get('ovf_provider_ui'), 'legacy');
    assert.ok(!location.href.includes('stock-provider-secret'));
    assert.ok(!location.href.includes('stock-pkce-secret'));
    await assert.rejects(auth.finishRauthyGoogleReturn(config, new AbortController().signal), /google_expired/);
    assert.equal(assignments, beforeNavigation + 1, 'provider fallback cannot loop');
    location.href = origin + '/auth/v1/providers/callback?code=stock-code&state=stock-state';
    sessionStorage.setItem('provider_login_page', 'https://evil.example/auth/v1/account');
    await assert.rejects(auth.finishRauthyGoogleReturn(config, new AbortController().signal), /google_expired/);
    assert.equal(assignments, beforeNavigation + 1, 'untrusted provider entry cannot trigger a redirect');
    sessionStorage.setItem('provider_login_page', origin + '/auth/v1/account');
    sessionStorage.setItem('ovf:rauthy:google', 'malformed');
    await assert.rejects(auth.finishRauthyGoogleReturn(config, new AbortController().signal), /google_expired/);
    assert.equal(assignments, beforeNavigation + 1, 'malformed custom state must not fall back to a different flow');
    // A delayed cancellation from an older dialog cannot remove a new login transaction.
    location.href = origin + '/login';
    sessionStorage.clear();
    localStorage.clear();
    const oldTransaction = await oidc.prepareOidcPkceLogin(config, { redirectPath: '/auth/callback' });
    const newTransaction = await oidc.prepareOidcPkceLogin(config, { redirectPath: '/auth/callback' });
    oidc.cancelOidcTransaction(oldTransaction.state);
    assert.equal(JSON.parse(sessionStorage.getItem('ovf:oidc:pkce')).state, newTransaction.state);
    const expired = JSON.parse(sessionStorage.getItem('ovf:oidc:pkce'));
    expired.createdAt = Date.now() - 600001;
    sessionStorage.setItem('ovf:oidc:pkce', JSON.stringify(expired));
    const beforeExpiry = records.length;
    await assert.rejects(oidc.completeOidcPkceRedirect(config, origin + '/auth/callback?code=expired&state=' + newTransaction.state), /hết hạn/);
    assert.equal(records.length, beforeExpiry, 'expired code must never reach the token endpoint');
    oidc.clearOidcTransaction();
    assert.ok(records.every(record => !record.url.includes('/api/v1/')), 'GIS profile/session endpoints are not reused');
});
