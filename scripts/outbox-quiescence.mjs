/**
 * Stabilize serial QA fixtures before an insert-only, same-store backup round trip.
 * Active webhooks are rejected: this helper must not deliver third-party messages.
 * The caller must stop business writes while it captures/restores the snapshot.
 */
export async function waitForQaOutboxIdle(baseUrl, token, { timeoutMs = 30_000, fetchImpl = fetch } = {}) {
  const base = baseUrl.replace(/\/+$/, '');
  const deadline = Date.now() + timeoutMs;
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  async function request(path, method = 'GET') {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('QA outbox did not become idle before backup');
    const response = await fetchImpl(base + path, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(Math.min(remaining, 10_000)),
    });
    if (!response.ok) throw new Error('QA outbox request failed: ' + path + ' HTTP ' + response.status);
    return response.json();
  }
  const hooks = await request('/api/webhooks');
  if (!Array.isArray(hooks) || hooks.some(hook => hook.is_active !== false)) {
    throw new Error('QA backup drain requires a tenant without active webhooks');
  }
  let stable = 0;
  let fingerprint = '';
  let dispatched = 0;
  while (Date.now() < deadline) {
    const result = await request('/api/outbox/dispatch?limit=100', 'POST');
    if (!Number.isInteger(result.events_claimed) || result.events_claimed < 0 ||
        result.deliveries_failed !== 0 || result.deliveries_succeeded !== 0) {
      throw new Error('QA outbox drain returned an invalid or unexpected delivery result');
    }
    dispatched += result.events_claimed;
    const events = await request('/api/outbox?limit=100');
    if (!Array.isArray(events)) throw new Error('QA outbox returned an invalid event list');
    const next = JSON.stringify(events.map(event => [event.id, event.dispatched_at, event.status]));
    // A worker can already hold a lease when our dispatcher claims zero. Wait
    // for visible pending rows and for repeated stable zero-claim observations.
    if (result.events_claimed === 0 && events.every(event => Boolean(event.dispatched_at))) {
      stable = fingerprint === next ? stable + 1 : 1;
      if (stable >= 2) return { dispatched };
    } else {
      stable = 0;
    }
    fingerprint = next;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error('QA outbox did not become idle before backup');
}
