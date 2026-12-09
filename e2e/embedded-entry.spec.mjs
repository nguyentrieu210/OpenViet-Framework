import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

const BASE_URL = (process.env.OVF_E2E_BASE_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');
const ORIGIN = new URL(BASE_URL).origin;
const IDENTITY = ORIGIN + '/auth/v1';
const WORKER = '/auth/v1/_app/immutable/workers/pow-BqNzXLEp.js';
const CSRF = 'embedded-browser-fixture-csrf';
const EMAIL = 'entry-fixture@example.test';
const PASSWORD = 'BrowserFixtureOnly-42!';
const PRINCIPAL = {
  user_id: 'embedded-browser-fixture-user',
  tenant_id: '11111111-1111-4111-8111-111111111111',
  roles: ['viewer'],
};
const RECOVERY_PATH = '/auth/v1/users/fixtureuser/reset/' + 'A'.repeat(64);
const POLICY = { length_min: 12, length_max: 64, include_lower_case: 1, include_upper_case: 1, include_digits: 1 };

/**
 * Deterministic browser protocol fixture only. No live credentials or real email
 * are used. The worker returns a synthetic proof and the token has no signature.
 * These tests exercise assembled UI, PKCE wiring, cancellation and API responses;
 * they do not certify Rauthy compatibility, password verification or JWT signing.
 */
async function installEmbeddedFixture(page, options = {}) {
  const state = {
    authorizationPages: [], grants: [], exchanges: [], emails: [], recoveryReads: 0,
    recoveryWrites: [], otpStarts: [], otpFinishes: [], meCalls: 0, meSettled: 0,
    abortedMe: 0, workerLoads: 0, powCalls: 0, documentAuthRequests: [],
  };
  const accessToken = [
    Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: PRINCIPAL.user_id, exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url'),
    'deterministic-browser-fixture-no-real-signature',
  ].join('.');
  const config = {
    auth_mode: 'oidc_jwks', oidc_pkce_enabled: true, provider_name: 'OpenViet ID',
    issuer: IDENTITY, client_id: 'openviet-web',
    authorize_url: IDENTITY + '/oidc/authorize', token_url: IDENTITY + '/oidc/token',
    registration_url: IDENTITY + '/users/register', password_reset_url: IDENTITY + '/users/password_reset',
    account_url: IDENTITY + '/account', end_session_url: null,
    allow_developer_login: false, scopes: 'openid profile email',
    rauthy_embedded: { version: '0.38', base_url: IDENTITY, pow_worker_url: ORIGIN + WORKER },
  };
  let releaseMe;
  let releaseEmail;
  const meGate = new Promise(resolve => { releaseMe = resolve; });
  const emailGate = new Promise(resolve => { releaseEmail = resolve; });
  const json = (route, body, status = 200, headers = {}) => route.fulfill({
    status, contentType: 'application/json', body: JSON.stringify(body), headers,
  });
  const callback = stateValue => ORIGIN + '/auth/callback?' + new URLSearchParams({
    code: 'embedded-fixture-code', state: stateValue,
  });
  page.on('requestfailed', request => {
    if (new URL(request.url()).pathname === '/api/auth/me') state.abortedMe += 1;
  });

  await page.context().route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/health') return json(route, {
      status: 'ok', mode: 'development', platform: 'OpenVietFramework',
      apps: 1, doctypes: 0, documents_enabled: true, storage_backend: 'memory',
      auth_mode: config.auth_mode,
    });
    if (path === '/api/auth/config') return json(route, config);
    if (path === '/api/apps') return json(route, [{
      id: 'fixture-app', label: 'Ứng dụng kiểm thử', version: 1, dependencies: [],
      description: 'Chỉ dùng trong fixture trình duyệt', doctypes: [],
    }]);
    if (path === '/api/auth/me') {
      state.meCalls += 1;
      if (options.holdMe) await meGate;
      try {
        if (options.invalidMe) return await json(route, { error: 'unauthorized' }, 401);
        if (options.pending) return await json(route, { error: 'identity_access_pending' }, 403);
        return await json(route, PRINCIPAL);
      } finally {
        state.meSettled += 1;
      }
    }
    return json(route, { error: 'unexpected_fixture_endpoint', path }, 404);
  });

  // Context routing also handles the module worker's script request.
  await page.context().route('**/auth/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (request.resourceType() === 'document') {
      state.documentAuthRequests.push(path);
      // The actual preview/Caddy rule must serve the app for the reset page.
      if (path === RECOVERY_PATH) return route.continue();
      return route.fulfill({ status: 500, contentType: 'text/html', body: '<h1>Unexpected hosted identity navigation</h1>' });
    }
    if (path === WORKER) {
      state.workerLoads += 1;
      return route.fulfill({
        contentType: 'application/javascript',
        body: 'self.onmessage = () => self.postMessage("browser-fixture-proof-not-real-pow");',
      });
    }
    if (path === '/auth/v1/pow' && method === 'POST') {
      state.powCalls += 1;
      return route.fulfill({ contentType: 'text/plain', body: 'browser-fixture-challenge' });
    }
    if (path === '/auth/v1/providers/minimal') return json(route, []);
    if (path === '/auth/v1/oidc/authorize' && method === 'GET') {
      state.authorizationPages.push(Object.fromEntries(url.searchParams));
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Embedded fixture</title><template id="tpl_csrf_token">' + CSRF + '</template>',
      });
    }
    if (path === '/auth/v1/oidc/authorize' && method === 'POST') {
      const body = request.postDataJSON();
      state.grants.push({ body, csrf: request.headers()['x-csrf-token'] });
      if (options.badPassword) return json(route, { error: 'unauthorized' }, 401);
      if (options.mfa) return json(route, [{
        code: 'fixture-mfa-login-code',
        active_otps: [{ otp_id: 'fixture-authenticator', otp_kind: 'time' }],
      }], 200, { 'X-CSRF-TOKEN': CSRF });
      return json(route, {}, 202, { Location: callback(body.state) });
    }
    if (path === '/auth/v1/oidc/token' && method === 'POST') {
      state.exchanges.push(Object.fromEntries(new URLSearchParams(request.postData() || '')));
      return json(route, { access_token: accessToken, token_type: 'Bearer', expires_in: 1800 });
    }
    if ((path === '/auth/v1/users/register' || path === '/auth/v1/users/request_reset') && method === 'POST') {
      state.emails.push({ path, body: request.postDataJSON() });
      if (options.holdEmail) await emailGate;
      return json(route, {}, 200);
    }
    if (path === '/auth/v1/users/otp_start' && method === 'POST') {
      state.otpStarts.push(request.postDataJSON());
      return json(route, { code: 'fixture-otp-attempt' });
    }
    if (path === '/auth/v1/users/otp_finish' && method === 'POST') {
      state.otpFinishes.push(request.postDataJSON());
      return json(route, { loc: callback(state.grants.at(-1).body.state) }, 202);
    }
    if (path === RECOVERY_PATH && method === 'GET') {
      state.recoveryReads += 1;
      return options.expiredRecovery
        ? json(route, { error: 'expired' }, 410)
        : json(route, { csrf_token: 'fixture-recovery-csrf', password_policy: POLICY });
    }
    if (path === '/auth/v1/users/fixtureuser/reset' && method === 'PUT') {
      state.recoveryWrites.push({ body: request.postDataJSON(), csrf: request.headers()['x-pwd-csrf-token'] });
      return json(route, {}, 202);
    }
    return json(route, { error: 'unexpected_fixture_identity_endpoint', path, method }, 404);
  });
  return { state, config, accessToken, releaseMe: () => releaseMe(), releaseEmail: () => releaseEmail() };
}

const dialog = page => page.locator('.ovf-account-dialog');
const tokenInBrowser = page => page.evaluate(() => sessionStorage.getItem('ovf:session:token'));

async function submitPassword(page, next = '/apps') {
  await page.goto('/login?next=' + encodeURIComponent(next));
  await dialog(page).getByLabel('Email', { exact: true }).fill(EMAIL);
  await dialog(page).getByLabel('Mật khẩu', { exact: true }).fill(PASSWORD);
  await dialog(page).getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

test.describe('Embedded Vietnamese entry (deterministic browser fixture)', () => {
  test('landing reuses GIS assets with a single main landmark and matching dark account dialog', async ({ page }) => {
    await installEmbeddedFixture(page);
    await page.goto('/');
    await expect(page.getByRole('main')).toHaveCount(1);
    const image = page.locator('.ovf-landing-hero-visual img[fetchpriority="high"]');
    await expect.poll(() => image.evaluate(node => node.naturalWidth)).toBeGreaterThan(0);
    await expect(page.locator('.ovf-entry-header')).toHaveCount(0);
    if (process.env.OVF_QA_SCREENSHOTS) await page.screenshot({path: process.env.OVF_QA_SCREENSHOTS + '/landing-desktop.jpg', type: 'jpeg', animations: 'disabled', quality: 85, fullPage: true});
    await page.getByRole('button', {name: 'Chuyển sang giao diện tối', exact: true}).click();
    await expect(page.locator('.ovf-landing')).toHaveAttribute('data-theme', 'dark');
    await page.locator('[data-entry-login]').click();
    await expect(dialog(page).getByLabel('Email', {exact: true})).toBeFocused();
    expect(await dialog(page).evaluate(node => getComputedStyle(node).getPropertyValue('--color-bg-2').trim())).toBe('#192333');
    if (process.env.OVF_QA_SCREENSHOTS) await page.screenshot({path: process.env.OVF_QA_SCREENSHOTS + '/login-desktop-dark.jpg', type: 'jpeg', animations: 'disabled', quality: 85});
  });

  test('custom password form keeps the page local and opens the registry after PKCE and API verification', async ({ page }) => {
    const fixture = await installEmbeddedFixture(page);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await submitPassword(page);
    await expect(page).toHaveURL(BASE_URL + '/apps');
    await expect(page.getByRole('heading', { name: 'Ứng dụng của bạn', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Mở Ứng dụng kiểm thử', exact: true })).toBeVisible();
    expect(fixture.state.documentAuthRequests).toEqual([]);
    expect(fixture.state.authorizationPages).toHaveLength(1);
    expect(fixture.state.grants).toHaveLength(1);
    expect(fixture.state.exchanges).toHaveLength(1);
    const authorization = fixture.state.authorizationPages[0];
    const grant = fixture.state.grants[0];
    const exchange = fixture.state.exchanges[0];
    expect(authorization.redirect_uri).toBe(ORIGIN + '/auth/callback');
    expect(authorization.prompt).toBe('login');
    expect(grant.csrf).toBe(CSRF);
    expect(grant.body.email).toBe(EMAIL);
    expect(grant.body.pow).toBe('browser-fixture-proof-not-real-pow');
    expect(grant.body.state).toBe(authorization.state);
    expect(exchange.grant_type).toBe('authorization_code');
    expect(exchange.client_secret).toBeUndefined();
    expect(createHash('sha256').update(exchange.code_verifier).digest('base64url')).toBe(authorization.code_challenge);
    expect(fixture.state.workerLoads).toBeGreaterThan(0);
    expect(fixture.state.meCalls).toBe(1);
    expect(await tokenInBrowser(page)).toBe(fixture.accessToken);
    expect(pageErrors).toEqual([]);
  });

  test('pending organization access stays outside Workbench and can reopen the custom login', async ({ page }) => {
    const { state } = await installEmbeddedFixture(page, { pending: true });
    await submitPassword(page);
    await expect(page).toHaveURL(BASE_URL + '/setup');
    await expect(page.getByRole('heading', { name: 'Chờ cấp quyền truy cập', exact: true })).toBeVisible();
    await expect(page.locator('.ovf-workbench')).toHaveCount(0);
    await page.getByRole('button', { name: 'Đăng nhập lại', exact: true }).click();
    await expect(dialog(page).getByLabel('Mật khẩu', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    expect(state.documentAuthRequests).toEqual([]);
  });

  for (const scenario of [
    { name: 'wrong password', options: { badPassword: true }, exchanges: 0, meCalls: 0 },
    { name: 'API-rejected token', options: { invalidMe: true }, exchanges: 1, meCalls: 1 },
  ]) {
    test(scenario.name + ' keeps the modal open without persisting a browser session', async ({ page }) => {
      const { state } = await installEmbeddedFixture(page, scenario.options);
      await submitPassword(page);
      await expect(dialog(page).getByRole('alert').first()).toBeVisible();
      await expect(dialog(page).getByLabel('Email', { exact: true })).toBeEnabled();
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
      expect(state.exchanges).toHaveLength(scenario.exchanges);
      expect(state.meCalls).toBe(scenario.meCalls);
      expect(await tokenInBrowser(page)).toBeNull();
      await expect(page.locator('.ovf-workbench')).toHaveCount(0);
    });
  }

  test('OTP challenge focuses each step and completes through the same verified session boundary', async ({ page }) => {
    const { state, accessToken } = await installEmbeddedFixture(page, { mfa: true });
    await submitPassword(page);
    const method = dialog(page).getByRole('button', { name: 'Dùng ứng dụng xác thực', exact: true });
    await expect(method).toBeFocused();
    await method.click();
    const otp = dialog(page).getByLabel('Mã xác minh', { exact: true });
    await expect(otp).toBeFocused();
    await otp.fill('123456');
    await dialog(page).getByRole('button', { name: 'Xác minh', exact: true }).click();
    await expect(page).toHaveURL(BASE_URL + '/apps');
    expect(state.otpStarts).toEqual([{ otp_id: 'fixture-authenticator', purpose: { Login: 'fixture-mfa-login-code' } }]);
    expect(state.otpFinishes).toEqual([{ code: 'fixture-otp-attempt', otp_code: '123456' }]);
    expect(state.exchanges).toHaveLength(1);
    expect(await tokenInBrowser(page)).toBe(accessToken);
  });

  test('registration sends the entered name/email and prevents edits while delivery is pending', async ({ page }) => {
    const fixture = await installEmbeddedFixture(page, { holdEmail: true });
    try {
      await page.goto('/signup');
      await dialog(page).getByLabel('Tên của bạn', { exact: true }).fill('Người dùng kiểm thử');
      await dialog(page).getByLabel('Email', { exact: true }).fill(EMAIL);
      await expect(dialog(page).locator('input[type="password"]')).toHaveCount(0);
      await dialog(page).getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
      await expect.poll(() => fixture.state.emails.length).toBe(1);
      await expect(dialog(page).getByLabel('Email', { exact: true })).toBeDisabled();
      await expect(dialog(page).getByLabel('Tên của bạn', { exact: true })).toBeDisabled();
      fixture.releaseEmail();
      await expect(dialog(page).getByRole('status')).toContainText('Kiểm tra email của bạn');
      await expect(dialog(page).getByRole('status')).toContainText(EMAIL);
      expect(fixture.state.emails[0].path).toBe('/auth/v1/users/register');
      expect(fixture.state.emails[0].body).toMatchObject({
        email: EMAIL, given_name: 'Người dùng kiểm thử', redirect_uri: ORIGIN + '/login',
        pow: 'browser-fixture-proof-not-real-pow',
      });
      expect(fixture.state.emails[0].body.password).toBeUndefined();
      expect(await tokenInBrowser(page)).toBeNull();
    } finally {
      fixture.releaseEmail();
    }
  });

  test('forgot password sends a reset email and returns to the custom sign-in form', async ({ page }) => {
    const { state } = await installEmbeddedFixture(page);
    await page.goto('/forgot-password');
    await dialog(page).getByLabel('Email', { exact: true }).fill(EMAIL);
    await dialog(page).getByRole('button', { name: 'Gửi liên kết đặt lại', exact: true }).click();
    await expect(dialog(page).getByRole('status')).toContainText('Nếu địa chỉ này có tài khoản');
    expect(state.emails).toHaveLength(1);
    expect(state.emails[0].path).toBe('/auth/v1/users/request_reset');
    expect(state.emails[0].body).toMatchObject({ email: EMAIL, redirect_uri: ORIGIN + '/login' });
    expect(state.emails[0].body.given_name).toBeUndefined();
    await dialog(page).getByRole('link', { name: 'Đăng nhập', exact: true }).click();
    await expect(dialog(page).getByLabel('Mật khẩu', { exact: true })).toBeVisible();
    expect(await tokenInBrowser(page)).toBeNull();
  });

  test('recovery checks policy and confirmation, then saves with reset CSRF and removes the one-use URL', async ({ page }) => {
    const { state } = await installEmbeddedFixture(page);
    await page.goto(RECOVERY_PATH + '?type=new_user');
    await expect(page.getByRole('heading', { name: 'Xác minh tài khoản', exact: true })).toBeVisible();
    await expect(page).toHaveTitle('Xác minh tài khoản | OpenViet');
    const password = page.getByLabel('Mật khẩu mới', { exact: true });
    const confirmation = page.getByLabel('Xác nhận mật khẩu', { exact: true });
    await expect(password).toHaveAttribute('minlength', '12');
    await password.fill(PASSWORD);
    await confirmation.fill('DifferentFixture-42!');
    await page.getByRole('button', { name: 'Lưu mật khẩu', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Hai mật khẩu chưa khớp');
    expect(state.recoveryWrites).toHaveLength(0);
    await confirmation.fill(PASSWORD);
    await page.getByRole('button', { name: 'Lưu mật khẩu', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Đã lưu thông tin đăng nhập');
    await expect(page).toHaveURL(BASE_URL + '/login');
    expect(state.recoveryReads).toBe(1);
    expect(state.recoveryWrites).toEqual([{
      body: { password: PASSWORD, magic_link_id: 'A'.repeat(64) }, csrf: 'fixture-recovery-csrf',
    }]);
    expect(await tokenInBrowser(page)).toBeNull();
    await page.getByRole('link', { name: 'Đăng nhập', exact: true }).click();
    await expect(dialog(page).getByLabel('Email', { exact: true })).toBeVisible();
  });

  test('an expired recovery link offers a Vietnamese next step without showing the password form', async ({ page }) => {
    const { state } = await installEmbeddedFixture(page, { expiredRecovery: true });
    await page.goto(RECOVERY_PATH);
    await expect(page.getByRole('alert')).toContainText('Liên kết đã hết hạn hoặc đã được sử dụng');
    await expect(page.getByRole('link', { name: 'Quay lại đăng nhập', exact: true })).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    expect(state.recoveryReads).toBe(1);
    expect(state.recoveryWrites).toHaveLength(0);
  });

  test('closing login during API verification aborts the request and cannot sign the user in later', async ({ page }) => {
    const fixture = await installEmbeddedFixture(page, { holdMe: true });
    try {
      await submitPassword(page);
      await expect.poll(() => fixture.state.meCalls).toBe(1);
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await expect(page).toHaveURL(BASE_URL + '/');
      fixture.releaseMe();
      await expect.poll(() => fixture.state.meSettled).toBe(1);
      await expect.poll(() => fixture.state.abortedMe).toBe(1);
      expect(await tokenInBrowser(page)).toBeNull();
      await expect(page).toHaveURL(BASE_URL + '/');
      await expect(page.locator('[data-entry-login]')).toBeFocused();
      await page.reload();
      await expect(page.locator('[data-entry-login]')).toHaveText('Đăng nhập');
      expect(fixture.state.meCalls).toBe(1);
      expect(await tokenInBrowser(page)).toBeNull();
    } finally {
      fixture.releaseMe();
    }
  });

  test('mobile menu and account modal retain keyboard focus and fit a 360px viewport', async ({ page }) => {
    await installEmbeddedFixture(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu điều hướng', exact: true });
    await menu.click();
    await expect(page.getByRole('navigation', { name: 'Điều hướng trên điện thoại', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(page.getByRole('navigation', { name: 'Điều hướng trên điện thoại', exact: true })).toHaveCount(0);
    const trigger = page.locator('[data-entry-login]');
    await trigger.focus();
    await trigger.press('Enter');
    await expect(dialog(page).getByLabel('Email', { exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.ovf-account-dialog')))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.OVF_QA_SCREENSHOTS) await page.screenshot({
      path: process.env.OVF_QA_SCREENSHOTS + '/embedded-entry-login-mobile.jpg', type: 'jpeg', animations: 'disabled', quality: 80,
    });
    await page.setViewportSize({width: 360, height: 480});
    await dialog(page).getByRole('button', {name: 'Đăng nhập', exact: true}).scrollIntoViewIfNeeded();
    await expect(dialog(page).getByRole('button', {name: 'Đăng nhập', exact: true})).toBeInViewport();
    const bounds = await dialog(page).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
