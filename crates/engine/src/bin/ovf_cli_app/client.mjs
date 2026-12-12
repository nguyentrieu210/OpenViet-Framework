// OpenViet Framework • generated app client (Node 22+ or browser).
// Keep credentials in the caller, outside the project and its distribution package.
export function connect(origin, token) {
  const base = new URL(origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new TypeError('Expected an HTTP(S) origin without credentials');
  }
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
      const response = await fetch(new URL(path + suffix, base), {
        method, headers, body: JSON.stringify(body), redirect: 'error',
      });
      const result = response.status === 204 ? undefined : await response.json();
      if (!response.ok) {
        throw Object.assign(new Error(method + ' ' + path + ' HTTP ' + response.status),
          { status: response.status, details: result });
      }
      return result;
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
