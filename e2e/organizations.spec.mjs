import { expect, test } from '@playwright/test';

// Browser protocol fixture only. Server/RS256/PG tests cover real authorization.
const EXPIRY = () => new Date(Date.now() + 900_000).toISOString();
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const TENANT_C = '33333333-3333-4333-8333-333333333333';
const SOURCE_TOKEN = () => [
  Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url'),
  Buffer.from(JSON.stringify({ sub: 'organization-browser-user', exp: Math.floor(Date.now() / 1000) + 1800 })).toString('base64url'),
  'protocol-fixture-signature',
].join('.');
function org(tenant_id, name, status = 'active', user_type = 'system') {
  return { tenant_id, name, user_id: 'identity:browser-user', status, roles: user_type === 'website' ? ['viewer'] : ['admin'], user_type, can_access_workbench: user_type === 'system' };
}
function principal(organization) {
  return { tenant_id: organization.tenant_id, user_id: organization.user_id, roles: organization.roles, capability_roles: organization.roles, user_type: organization.user_type, can_access_workbench: organization.can_access_workbench };
}
async function fixture(page, options = {}) {
  const source = SOURCE_TOKEN();
  const state = {
    organizations: options.pending ? [] : [org(TENANT_A, 'Tổ chức Alpha'), org(TENANT_B, 'Tổ chức Beta'), org(TENANT_C, 'Tổ chức đã ngừng', 'revoked')],
    requests: [], creates: [], sessions: new Map(), source, failedOnce: false, currentSessionRevoked: Boolean(options.revokedSession),
  };
  const rejectedSession = 'ovf_session_' + 'f'.repeat(64);
  await page.addInitScript(({ token, sourceToken, expiresAt }) => {
    sessionStorage.setItem('ovf:session:token', token);
    sessionStorage.setItem('ovf:session:metadata', JSON.stringify({ apiBase: '', sourceToken, expiresAt }));
  }, { token: options.revokedSession || options.initialSession ? rejectedSession : source, sourceToken: options.revokedSession || options.initialSession ? source : undefined, expiresAt: Date.now() + 1800_000 });
  if (options.initialSession) state.sessions.set(rejectedSession, state.organizations[0]);
  let sequence = 0;
  const issue = organization => {
    const token = 'ovf_session_' + (++sequence).toString(16).padStart(64, '0');
    state.sessions.set(token, organization);
    return { token, expires_at: EXPIRY(), organization, principal: principal(organization) };
  };
  await page.route('**/api/**', async route => {
    if (new URL(route.request().url()).pathname === '/api/marketplace/service-apps') return route.fulfill({json: []});
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const authorization = request.headers().authorization || '';
    state.requests.push({ path, method, authorization, url: request.url() });
    const token = authorization.replace(/^Bearer /, '');
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) });
    if (path === '/api/health') return reply({ status: 'ok', documents_enabled: true, auth_mode: 'oidc_jwks', storage_backend: 'fixture', platform: 'Test', apps: 0, doctypes: 0 });
    if (path === '/api/auth/config') return reply({ auth_mode: 'oidc_jwks', oidc_pkce_enabled: true, organizations_enabled: true, issuer: 'https://identity.test', client_id: 'ovf-web', authorize_url: 'https://identity.test/authorize', token_url: 'https://identity.test/token', scopes: 'openid profile email', provider_name: 'Test Identity', allow_developer_login: false });
    if (path === '/api/auth/me') {
      if (state.currentSessionRevoked && token === rejectedSession) return reply({ error: 'unauthorized' }, 401);
      if (state.sessions.has(token)) return reply(principal(state.sessions.get(token)));
      if (token === source && options.currentTenantDenied) return reply({ error: 'forbidden' }, 403);
      if (token === source && !options.pending) return reply(principal(state.organizations[0]));
      return reply({ error: 'identity_access_pending' }, 403);
    }
    if (path === '/api/identity') {
      if (options.revokedSession && (token !== source || options.invalidSource)) return reply({ error: 'unauthorized' }, 401);
      return reply({ issuer: 'https://identity.test', subject: 'organization-browser-user', email: 'member@example.test', email_verified: true, display_name: 'Người dùng thử', expires_at: EXPIRY(), organizations: state.organizations });
    }
    if (path === '/api/organizations' && method === 'POST') {
      const body = request.postDataJSON(); state.creates.push(body);
      if (options.failFirstCreate && !state.failedOnce) { state.failedOnce = true; return reply({ message: 'Kết nối tạm thời gián đoạn.' }, 503); }
      const created = org(TENANT_A, body.name); state.organizations = [created];
      return reply(issue(created), 201);
    }
    if (/^\/api\/organizations\/[^/]+\/session$/.test(path)) {
      const selected = state.organizations.find(value => value.tenant_id === path.split('/')[3]);
      if (!selected || selected.status !== 'active' || token !== source) return reply({ error: 'forbidden' }, 403);
      return reply(issue(selected));
    }
    if (path === '/api/auth/session/logout') { state.sessions.delete(token); return reply(null, 204); }
    if (path === '/api/invitations/accept') {
      state.accepted = request.postDataJSON();
      const joined = org(TENANT_B, 'Cổng khách hàng Beta', 'active', 'website');
      state.organizations.push(joined); return reply(issue(joined));
    }
    if (path === '/api/organization/members') return reply([{ ...principal(state.organizations[0] || org(TENANT_A, 'Alpha')), display_name: 'Người dùng thử', email: 'member@example.test', status: 'active' }]);
    if (path === '/api/admin/roles' || path === '/api/organization/invitations' || path === '/api/apps' || path.startsWith('/api/member-content/') || path === '/api/notifications') return reply([]);
    return reply([]);
  });
  return state;
}

test('pending identity creates its own organization with retry-stable idempotency and an issued session', async ({ page }) => {
  const state = await fixture(page, { pending: true, failFirstCreate: true });
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Tổ chức của bạn', exact: true })).toBeVisible();
  await page.getByLabel('Tên tổ chức', { exact: true }).fill('Công ty Minh An');
  await page.getByLabel('Tên hiển thị của bạn').fill('Nguyễn An');
  await page.getByRole('button', { name: 'Tạo tổ chức và bắt đầu', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Kết nối tạm thời gián đoạn');
  await expect(page.getByLabel('Tên tổ chức', { exact: true })).toHaveValue('Công ty Minh An');
  await page.getByRole('button', { name: 'Tạo tổ chức và bắt đầu', exact: true }).click();
  await expect(page).toHaveURL(/\/apps$/);
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Công ty Minh An');
  expect(state.creates).toHaveLength(2);
  expect(state.creates[0].idempotency_key).toBe(state.creates[1].idempotency_key);
  expect(Object.keys(state.creates[0]).sort()).toEqual(['display_name', 'idempotency_key', 'name']);
  const saved = await page.evaluate(() => ({ token: sessionStorage.getItem('ovf:session:token'), metadata: JSON.parse(sessionStorage.getItem('ovf:session:metadata')) }));
  expect(saved.token).toMatch(/^ovf_session_/);
  expect(saved.metadata.sourceToken).toBe(state.source);
});

test('launcher switches only an available organization and account shows the new tenant', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/apps');
  const selector = page.getByLabel('Không gian tổ chức', { exact: true });
  await expect(selector).toHaveValue(TENANT_A);
  await expect(selector.locator('option[value="' + TENANT_C + '"]')).toBeDisabled();
  await selector.selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Tổ chức Beta');
  const switchRequest = state.requests.find(value => value.path === '/api/organizations/' + TENANT_B + '/session');
  expect(switchRequest.authorization).toBe('Bearer ' + state.source);
  await page.getByRole('link', { name: 'Tài khoản của tôi', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tài khoản của tôi', exact: true })).toBeVisible();
  await expect(page.locator('.ovf-entry-account-details').first()).toContainText(TENANT_B);
  await expect(page.getByRole('heading', { name: 'Danh tính xác thực', exact: true })).toBeVisible();
});

test('addressed invitation survives identity-pending routing and removes the fragment before acceptance', async ({ page }) => {
  const state = await fixture(page, { pending: true });
  const invitation = 'ovf_invite_' + 'a'.repeat(64);
  await page.goto('/invite#token=' + invitation);
  await expect(page).toHaveURL(/\/invite$/);
  await expect(page.getByLabel('Mã lời mời', { exact: true })).toHaveValue(invitation);
  await expect(page.getByRole('heading', { name: 'Tham gia tổ chức', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Chấp nhận lời mời', exact: true }).click();
  await expect(page).toHaveURL(/\/portal$/);
  expect(state.accepted).toEqual({ invitation_token: invitation });
  expect(state.requests.every(value => !value.url.includes(invitation))).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem('ovf:pending-invitation'))).toBeNull();
});


test('a suspended current tenant keeps the verified identity available for another organization', async ({ page }) => {
  const state = await fixture(page, { currentTenantDenied: true });
  state.organizations[0].status = 'suspended';
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { name: 'Tổ chức của bạn', exact: true })).toBeVisible();
  const selector = page.getByLabel('Không gian tổ chức', { exact: true });
  await selector.selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(/\/apps$/);
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Tổ chức Beta');
});

test('a revoked organization session preserves a separately verified source identity for another organization', async ({ page }) => {
  const state = await fixture(page, { revokedSession: true });
  state.organizations[0].status = 'revoked';
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  await page.getByLabel('Không gian tổ chức', { exact: true }).selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(/\/apps$/);
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Tổ chức Beta');
  expect(state.requests.some(value => value.path === '/api/identity' && value.authorization === 'Bearer ' + state.source)).toBe(true);
});

test('a revoked organization session cannot recover from an invalid source credential', async ({ page }) => {
  await fixture(page, { revokedSession: true, invalidSource: true });
  await page.goto('/apps');
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('ovf:session:token'))).toBeNull();
});

test('revocation of an open organization session drops the tenant principal before selecting another organization', async ({ page }) => {
  const state = await fixture(page, { initialSession: true });
  await page.goto('/apps');
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Tổ chức Alpha');
  state.currentSessionRevoked = true;
  state.organizations[0].status = 'revoked';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.locator('.ovf-workbench')).toHaveCount(0);
  await page.getByLabel('Không gian tổ chức', { exact: true }).selectOption(TENANT_B);
  await page.getByRole('button', { name: 'Chuyển tổ chức', exact: true }).click();
  await expect(page).toHaveURL(/\/apps$/);
  await expect(page.locator('.ovf-org-selector-heading strong')).toHaveText('Tổ chức Beta');
});
