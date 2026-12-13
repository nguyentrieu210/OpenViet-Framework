// OpenViet Framework • generated app client (Node 22+ or browser).
// Keep credentials in the caller, outside the project and its distribution package.
export function connect(origin, token) {
  const endpoints = Array.isArray(origin) ? origin : [origin];
  if (!endpoints.length || endpoints.length > 4) throw new TypeError('Expected 1 to 4 trusted origins');
  const bases = endpoints.map(item => {
    const url = new URL(item);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new TypeError('Expected an HTTP(S) origin without credentials');
    }
    if (endpoints.length > 1 && url.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
      throw new TypeError('Replica origins must use HTTPS outside loopback');
    }
    return url;
  });
  let active = 0;
  if (!token) throw new TypeError('A tenant bearer token is required');

  return function documents(doctype) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(doctype)) throw new TypeError('Invalid DocType');
    const path = '/api/docs/__APP_ID__/' + doctype;
    const record = id => {
      if (!/^[a-f0-9-]{36}$/i.test(id)) throw new TypeError('Invalid record ID');
      return '/' + id;
    };

    async function request(method, suffix, body, key) {
      const headers = { Authorization: 'Bearer ' + token };
      if (key) headers['Idempotency-Key'] = key;
      if (body) headers['Content-Type'] = 'application/json';
      // Only creation with a stable idempotency key and reads can cross a
      // transport failure. Never replay transitions, PATCH or DELETE.
      const encoded = JSON.stringify(body);
      const attempts = method === 'GET' || (method === 'POST' && !suffix && key)
        ? bases.length : 1;
      const first = active;
      for (let i=0; i<attempts; i++) {
        const index = (first+i) % bases.length;
        let response, text;
        try {
          response = await fetch(new URL(path + suffix, bases[index]), {
            method, headers, body: encoded, redirect: 'error',
            signal: attempts > 1 ? AbortSignal.timeout(5000) : undefined,
          });
          text = await response.text();
        } catch (error) {
          if (i+1 === attempts) throw error;
          continue;
        }
        if ([502,503,504].includes(response.status) && i+1 < attempts) continue;
        let result;
        try { result = text ? JSON.parse(text) : undefined; }
        catch (error) { if (response.ok) throw error; }
        if (!response.ok) {
          throw Object.assign(new Error(method + ' ' + path + ' HTTP ' + response.status),
            { status: response.status, details: result });
        }
        active = index;
        return result;
      }
    }

    return {
      list: (params = {}) => request('GET', '?' + new URLSearchParams(params)),
      get: id => request('GET', record(id)),
      create: (data, key = crypto.randomUUID()) => request('POST', '', { data }, key),
      update: (id, expected_version, data) => request('PATCH', record(id), { expected_version, data }),
      migrateDrafts: (source_version, target_version, rows) =>
        request('POST', '/migrate-drafts', { source_version, target_version, rows }),
      trash: after => request('GET', '/trash' + (after ? '?' + new URLSearchParams({after}) : '')),
      restoreDraft: (id, expected_version) => request('POST', record(id) + '/restore', { expected_version }),
      deleteDraft: (id, expected_version) =>
        request('DELETE', record(id) + '?' + new URLSearchParams({ expected_version })),
      amend: (id, expected_source_version, data = {}, key = crypto.randomUUID()) =>
        request('POST', record(id) + '/amend', { expected_source_version, data }, key),
      submit: (id, expected_version) => request('POST', record(id) + '/submit', { expected_version }),
      cancel: (id, expected_version) => request('POST', record(id) + '/cancel', { expected_version }),
      workflow: (id, expected_version, action, comment) =>
        request('POST', record(id) + '/workflow', { expected_version, action, comment }),
    };
  };
}
