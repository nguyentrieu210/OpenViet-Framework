#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

const [command, argument, ...options] = process.argv.slice(2);
if (!argument || !['plan', 'apply'].includes(command) ||
    (command === 'plan' && options.length > 1) ||
    (command === 'apply' && options.shift() !== '--accept')) {
  throw new Error('plan APP [RECOVERY_DIGEST] | apply PLAN.json --accept [CAPABILITY ...]');
}
const service = new URL(process.env.OVF_ORIGIN);
if (service.href !== service.origin + '/' ||
    !(service.protocol === 'https:' ||
      (service.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(service.hostname)))) {
  throw new Error('OVF_ORIGIN requires a bare HTTPS origin or HTTP loopback');
}
const token = process.env.OVF_ADMIN_TOKEN;
if (!token) throw new Error('Missing OVF_ADMIN_TOKEN');

let body;
if (command === 'plan') {
  body = { app_id: argument, recover_from_digest: options[0] ?? null };
} else {
  const reviewed = JSON.parse(await readFile(argument, 'utf8'));
  if (reviewed.origin !== service.origin) throw new Error('Plan belongs to a different origin');
  body = { plan: reviewed.plan, accept_capabilities: options };
}
const response = await fetch(service.origin + '/api/marketplace/rollout/' + command, {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  body: JSON.stringify(body),
});
if (!response.ok) throw new Error('Rollout ' + command + ' rejected (HTTP ' + response.status + ')');
const result = await response.json();
const output = command === 'plan' ? { origin: service.origin, plan: result } : result;
console.log(JSON.stringify(output, null, 2));
