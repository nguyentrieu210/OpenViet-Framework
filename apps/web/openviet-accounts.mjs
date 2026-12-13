import { randomBytes } from 'node:crypto';

const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
const validName = value => text(value, 32) && /^[\p{L}\p{M}\p{N}\p{Zs}'.-]+$/u.test(value);

// Keep the provider's binding cookie and password CSRF token together. A browser
// gets a short-lived random handle, never the provider's session or CSRF header.
export function accountActions({ registration = false, recovery = false } = {}) {
  const resets = new Map();
  return async function handle(action, input, post, reply, fail) {
    if (action === 'account-status') return reply(200, {registration, recovery});
    if (action === 'register' || action === 'recover') {
      const signup = action === 'register';
      if (!(signup ? registration : recovery)) return fail(503, signup ? 'registrationOff' : 'recoveryOff');
      const {email, givenName, familyName, pow} = input;
      if (!text(email, 254) || !/^[^\s@]+@[^\s@]+$/.test(email) || !text(pow, 128) ||
          (signup && (!validName(givenName) || !validName(familyName)))) return fail(400, 'details');
      const result = signup
        ? await post('/users/register', {email, given_name:givenName, family_name:familyName, pow})
        : await post('/users/request_reset', {email, pow});
      if (result.status === 429) return fail(429, 'retry');
      if (signup && result.status === 403) return fail(403, 'registrationOff');
      if (signup && result.status === 400) return fail(400, 'details');
      // Never reveal whether an email is on file.
      if ([200, 202, 204, 409].includes(result.status)) return reply(200, {accepted:true});
      return fail();
    }
    if (action === 'verify-link') {
      const {user, token} = input;
      if (!text(user, 64) || !/^[a-zA-Z0-9_-]+$/.test(user) ||
          typeof token !== 'string' || !/^[a-zA-Z0-9]{64}$/.test(token)) return fail(400, 'link');
      if (resets.size >= 128) return fail(429, 'retry');
      const result = await post('/users/' + user + '/reset/' + token, null, null, false, 'GET');
      if (result.status === 429) return fail(429, 'retry');
      if (result.status >= 500) return fail();
      const cookie = result.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
      const csrf = result.json?.csrf_token;
      const policy = result.json?.password_policy;
      if (result.status !== 200 || !cookie || !csrf || !policy) return fail(400, 'link');
      const ticket = randomBytes(32).toString('base64url');
      const timer = setTimeout(() => resets.delete(ticket), 10 * 60_000);
      timer.unref();
      resets.set(ticket, {user, token, cookie, csrf, timer});
      return reply(200, {ticket, policy});
    }
    if (action !== 'set-password') return fail(404);
    const {ticket, password} = input;
    const entry = resets.get(ticket);
    if (!entry || entry.busy) return fail(400, 'link');
    if (!text(password, 1024)) return fail(400, 'policy');
    entry.busy = true;
    try {
      const result = await post('/users/' + entry.user + '/reset',
        {magic_link_id:entry.token, password}, entry, false, 'PUT');
      if (result.status === 400 && result.json?.message !== 'MFA code is missing') return fail(400,'policy');
      if (result.status === 429) return fail(429,'retry');
      if (result.status >= 500) return fail();
      resets.delete(ticket);
      clearTimeout(entry.timer);
      if (result.status === 202) return reply(200, {updated:true});
      if (result.json?.message === 'MFA code is missing') return fail(403,'mfa');
      return fail(400, 'link');
    } finally {
      entry.busy = false;
    }
  };
}
