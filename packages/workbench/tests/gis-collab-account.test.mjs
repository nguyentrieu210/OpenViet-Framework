import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GisClient, GisError } from '../src/gis/api.ts';

// SPEC 031 US5 against a stub of the OpenVietGis auth contract: one session per cookie,
// public auth/providers, CSRF-checked auth/logout-all that revokes every session of one user.
const users = { an: '00000000-0000-4000-8000-0000000000a1', binh: '00000000-0000-4000-8000-0000000000b1' };
function server(providers) {
  const sessions = new Map([['an-laptop', 'an'], ['an-phone', 'an'], ['binh', 'binh']]);
  const client = cookie => new GisClient(async (url, { method = 'GET', headers = {} }) => {
    const path = url.replace(/^\/api\/v1/, '');
    if (path === '/auth/providers') return Response.json(providers);
    const user = sessions.get(cookie);
    if (!user) return Response.json({ detail: 'session revoked' }, { status: 401 });
    if (path === '/auth/csrf') return Response.json({ token: 'csrf-' + cookie });
    if (path === '/me') return Response.json({ id: users[user], display_name: user });
    if (path === '/auth/logout-all' && method === 'POST') {
      if (headers['X-OpenVietGIS-CSRF'] !== 'csrf-' + cookie) return Response.json({}, { status: 403 });
      for (const [key, owner] of sessions) if (owner === user) sessions.delete(key);
      return new Response(null, { status: 204 });
    }
    return Response.json({}, { status: 404 });
  });
  return client;
}
const status = code => e => e instanceof GisError && e.status === code;

test('logout-all ends every session of the account and leaves other accounts signed in', async () => {
  const client = server([]);
  const [laptop, phone, other] = ['an-laptop', 'an-phone', 'binh'].map(client);
  assert.equal((await phone.session()).name, 'an');
  await laptop.logoutAll();
  await assert.rejects(laptop.session(), status(401));
  await assert.rejects(phone.session(), status(401));
  assert.equal((await other.session()).id, users.binh);
});

test('sign-in offers exactly the configured providers with their limits', async () => {
  const client = server([
    { id: 'rauthy', display_name: 'OpenViet ID', existing_accounts_only: true },
    { id: 'google', display_name: 'Google' },
  ])('nobody');
  assert.deepEqual(await client.signInProviders(), [
    { id: 'rauthy', name: 'OpenViet ID', existingOnly: true },
    { id: 'google', name: 'Google', existingOnly: false },
  ]);
  assert.equal(client.loginUrl('/app?view=map', 'google'), '/api/v1/auth/login/google?return_to=%2Fapp%3Fview%3Dmap');
  assert.equal(client.loginUrl('//evil.example', 'a/b'), '/api/v1/auth/login/a%2Fb?return_to=%2F');
  assert.deepEqual(await server([])('nobody').signInProviders(), []);
  await assert.rejects(server({ rauthy: {} })('nobody').signInProviders(), status(502));
  await assert.rejects(server([{ id: '', display_name: 'x' }])('nobody').signInProviders(), status(502));
});
