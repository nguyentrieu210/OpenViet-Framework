import { accountActions } from './openviet-accounts.mjs';
import { request } from 'node:https';
import { randomBytes } from 'node:crypto';

// Same-origin adapter for a trusted first-party Framework host. Neither the
// upstream address nor the OAuth client/redirect is supplied by the browser.
export function openVietLogin({ origin, issuer, connectHost, clientId, scopes, accounts, renew = false }) {
  const handleAccount = accountActions(accounts);
  const id = new URL(issuer);
  if (id.protocol !== 'https:' || new URL(origin).protocol !== 'https:') throw Error('HTTPS required');
  const basePath = id.pathname.replace(/\/+$/, '');
  const redirect = origin + '/auth/callback';
  const pending = new Map();
  const prefix = '/__ovf/id/';
  // The provider cookie and CSRF value never leave this process. A browser needs
  // both a secure cookie and the tab's binding to initiate another PKCE exchange.
  const live = new Map();
  const cookie = 'ovf_renew';
  const attrs = '; Path=/__ovf/id/; Secure; HttpOnly; SameSite=Strict';
  const lifetime = 10 * 3600 * 1000;
  if (renew) setInterval(() => {
    for (const [key, entry] of live) if (entry.until <= Date.now()) live.delete(key);
  }, 60000).unref();
  function upstream(agent, path, data, session, form = false, method = 'POST') {
    const body = method === 'GET' ? '' : form ? new URLSearchParams(data).toString() : JSON.stringify(data);
    return new Promise((resolve, reject) => {
      const req = request({
        hostname: connectHost || id.hostname, port: id.port || 443, servername: id.hostname,
        method, path: basePath + path, signal: AbortSignal.timeout(14000),
        headers: { host: id.host, accept: 'application/json', 'user-agent': agent, 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
          'content-length': Buffer.byteLength(body),
          ...(session ? { cookie: session.cookie, [method === 'PUT' ? 'x-pwd-csrf-token' : 'x-csrf-token']: session.csrf } : {}) },
      }, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { text += chunk; if (text.length > 65536) res.destroy(Error('Oversize response')); });
        res.on('error', reject);
        res.on('end', () => {
          let json;
          try { json = JSON.parse(text); } catch { /* The PoW challenge is plain text. */ }
          resolve({status:res.statusCode, headers:res.headers, text, json});
        });
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  return async (req, res, next) => {
    if (!req.url?.startsWith(prefix)) return next();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reply = (status, value) => { res.writeHead(status); res.end(JSON.stringify(value)); };
    const fail = (status = 502, error = 'unavailable') => reply(status, {error});
    if (req.method !== 'POST' || req.headers.origin !== origin ||
        (req.headers.host || req.headers[':authority']) !== new URL(origin).host ||
        req.headers['content-type'] !== 'application/json' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return fail(403);
    const post = upstream.bind(null, req.headers['user-agent'] || 'OpenViet Framework');
    const action = req.url.slice(prefix.length);
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16384) return fail(413);
      }
      let input;
      try { input = JSON.parse(body); } catch { return fail(400); }
      if (!input || typeof input !== 'object') return fail(400);
      const key = req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
      const current = renew && key && live.get(key);
      const bound = current && current.binding === input.binding;
      const discard = () => {
        live.delete(key);
        res.setHeader('Set-Cookie',cookie+'='+attrs+'; Max-Age=0');
      };
      const finish = (location, session) => {
        if (!location) return fail();
        const url = new URL(location);
        if (url.origin + url.pathname !== redirect || url.hash || url.username || url.password) return fail();
        if (renew && session && live.size < 4096) {
          if(current) live.delete(key);
          const handle=randomBytes(32).toString('base64url');
          const binding=randomBytes(32).toString('base64url');
          live.set(handle,{session,binding,until:Date.now()+lifetime});
          res.setHeader('Set-Cookie',cookie+'='+handle+attrs);
          return reply(200, {query:url.search,binding});
        }
        return reply(200, {query:url.search});
      };
      if (action === 'challenge') {
        const challenge = await post('/pow', {});
        if (challenge.status !== 200 || !challenge.text || challenge.text.length > 512) return fail();
        return reply(200, {challenge:challenge.text});
      }
      if (action === 'renew') {
        if (!bound) return fail(401,'expired');
        if (current.until <= Date.now()) { discard(); return fail(401,'expired'); }
        const {state,challenge}=input;
        if(typeof state!=='string'||typeof challenge!=='string'||
           !/^[\w-]{32}$/.test(state)||!/^[\w-]{43}$/.test(challenge)) return fail(400,'invalid');
        const result = await post('/oidc/authorize/refresh',{
          client_id:clientId,redirect_uri:redirect,scopes,state,
          code_challenge:challenge,code_challenge_method:'S256',
        },current.session);
        if(live.get(key)!==current)return fail(401,'expired');
        if(result.status===202)return finish(result.headers.location);
        if(result.status>=500 || result.status===429) return fail(503,'retry');
        // A new challenge, changed consent or a rejected session requires interactive sign-in.
        discard();
        return fail(401,'expired');
      }
      if (action === 'logout') {
        if(bound)discard();
        if (typeof input.hint !== 'string' || !input.hint) return fail(400);
        const result = await post('/oidc/logout', {id_token_hint:input.hint}, null, true);
        return result.status === 200 ? reply(200, {}) : fail();
      }
      if (action === 'otp') {
        const entry = pending.get(input.ticket);
        if (!entry || typeof input.otp !== 'string' || !/^\d{4,10}$/.test(input.otp)) return fail(401,'otp');
        pending.delete(input.ticket);
        const result = await post('/users/otp_finish', {code:entry.code, otp_code:input.otp}, entry.session);
        return result.status === 202 ? finish(result.json?.loc,entry.session) : fail(401,'otp');
      }
      if (action !== 'login') return await handleAccount(action, input, post, reply, fail);
      const {email,password,pow,state,challenge} = input;
      if (![email,password,pow,state,challenge].every(v => typeof v === 'string' && v.length > 0) ||
          email.length > 254 || password.length > 1024 || pow.length > 128 ||
          !/^[\w-]{32}$/.test(state) || !/^[\w-]{43}$/.test(challenge)) return fail(400,'invalid');
      const init = await post('/oidc/session', {});
      const providerCookie = init.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
      const csrf = init.json?.csrf_token;
      if (init.status !== 201 || !providerCookie || !csrf) return fail();
      const session = {cookie:providerCookie,csrf};
      const result = await post('/oidc/authorize', {
        email,password,pow,client_id:clientId,redirect_uri:redirect,scopes,state,
        code_challenge:challenge,code_challenge_method:'S256',
      }, session);
      if (result.status === 202) return finish(result.headers.location,session);
      if (result.status === 200 && Array.isArray(result.json)) {
        const method = result.json.find(m => m.active_otps?.length);
        if (!method) return fail(403,'mfa');
        const otp = method.active_otps.find(o => o.otp_kind === 'time') || method.active_otps[0];
        const start = await post('/users/otp_start', {otp_id:otp.otp_id,purpose:{Login:method.code}}, session);
        if (!start.json?.code || start.status >= 300 || pending.size >= 128) return fail();
        const ticket = randomBytes(32).toString('base64url');
        pending.set(ticket, {session,code:start.json.code});
        setTimeout(() => pending.delete(ticket), 120000).unref();
        return reply(200, {ticket,kind:otp.otp_kind});
      }
      if (result.status === 205 || result.status === 206) return fail(403,'account');
      if (result.status === 429) return fail(429,'retry');
      if ([400,401,403].includes(result.status)) return fail(401,'invalid');
      return fail();
    } catch { if (!res.headersSent) fail(); }
  };
}
