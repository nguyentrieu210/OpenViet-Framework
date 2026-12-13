import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountActions } from '../openviet-accounts.mjs';

function fixture(post, flags = {registration:true, recovery:true}) {
  const handler = accountActions(flags);
  return (action, input = {}) => handler(action, input, post,
    (status, value) => ({status, value}), (status = 502, error = 'unavailable') => ({status, error}));
}

const link = {user:'member123', token:'A'.repeat(64)};
const policy = {length_min:10, length_max:128};
const opened = {
  status:200, headers:{'set-cookie':['binding=fixture; HttpOnly; Secure']},
  json:{csrf_token:'fixture-csrf', password_policy:policy},
};

test('registration and recovery are disabled by default, including direct requests', async () => {
  const handle = fixture(() => assert.fail('unexpected provider request'), {});
  assert.deepEqual((await handle('account-status')).value, {registration:false,recovery:false});
  assert.equal((await handle('register')).error, 'registrationOff');
  assert.equal((await handle('recover')).error, 'recoveryOff');
  assert.equal((await handle('verify-link', {...link,user:'../users'})).error, 'link');
  assert.equal((await handle('verify-link', {...link,token:'bad'})).error, 'link');
});

test('account requests allow only identity fields and give neutral responses', async () => {
  const calls = [];
  const handle = fixture((path, data) => {
    calls.push([path,data]);
    return {status:calls.length === 1 ? 204 : 200};
  });
  const common = {email:'demo@example.test',pow:'proof'};
  const input = {...common, givenName:'An', familyName:'Nguyễn Văn', roles:['admin']};
  assert.equal((await handle('register', {...input, givenName:' '})).error,'details');
  assert.deepEqual((await handle('register',input)).value, {accepted:true});
  assert.deepEqual((await handle('recover',input)).value, {accepted:true});
  assert.deepEqual(calls, [
    ['/users/register',{...common,given_name:'An',family_name:'Nguyễn Văn'}],
    ['/users/request_reset',common],
  ]);
});

test('reset uses the original binding, is single-use and supports a password policy retry', async () => {
  let attempts = 0;
  const handle = fixture((path, data, session, form, method) => {
    if (method === 'GET') {
      assert.equal(path, '/users/member123/reset/' + link.token);
      return opened;
    }
    assert.equal(method,'PUT');
    assert.equal(path, '/users/member123/reset');
    assert.equal(session.cookie, 'binding=fixture');
    assert.equal(session.csrf,'fixture-csrf');
    assert.deepEqual(data, {magic_link_id:link.token,password:'fixture-only'});
    return {status:++attempts === 1 ? 400 : 202};
  });
  const result = await handle('verify-link',link);
  const {ticket} = result.value;
  assert.ok(ticket && ticket !== link.token);
  assert.deepEqual(result.value,{ticket,policy});
  const update = {ticket,password:'fixture-only'};
  assert.equal((await handle('set-password',update)).error,'policy');
  const pending = handle('set-password',update);
  assert.equal((await handle('set-password',update)).error,'link');
  assert.deepEqual((await pending).value,{updated:true});
  assert.equal((await handle('set-password',update)).error,'link');
  assert.equal(attempts,2);
});

test('a missing reset binding, expired link or required MFA cannot complete a reset', async () => {
  for (const response of [{...opened,headers:{}}, {...opened,status:404}]) {
    assert.equal((await fixture(() => response)('verify-link',link)).error,'link');
  }
  const handle = fixture((path, data) => data ? {status:400,json:{message:'MFA code is missing'}} : opened);
  const {ticket} = (await handle('verify-link',link)).value;
  assert.deepEqual(await handle('set-password',{ticket,password:'fixture-only'}),{status:403,error:'mfa'});
  assert.equal((await handle('set-password',{ticket,password:'fixture-only'})).error,'link');
});
