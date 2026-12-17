import test from 'node:test';
import assert from 'node:assert/strict';
import { saveResponseToFile } from '../src/downloads.ts';
import { fetchWithRateLimitRetry } from '../src/transferRequest.ts';

const MiB = 1024 * 1024;

// Fake timers: record each requested wait and fire it at once unless the test holds it.
const timers = { waits: [], hold: false };
globalThis.window = {
  setTimeout(fn, ms) {
    timers.waits.push(ms / 1000);
    if (!timers.hold) queueMicrotask(fn);
    return timers.waits.length;
  },
  clearTimeout() {},
};

function body(chunks, counter = { pulls: 0, cancelled: false }) {
  let index = 0;
  return new ReadableStream({
    pull(controller) {
      counter.pulls += 1;
      if (index < chunks.length) controller.enqueue(chunks[index++]);
      else controller.close();
    },
    cancel() { counter.cancelled = true; },
  }, { highWaterMark: 0 });
}

const response = (stream, length) => ({
  ok: true,
  status: 200,
  body: stream,
  headers: new Headers(length === undefined ? {} : { 'Content-Length': String(length) }),
});

function target() {
  const state = { written: 0, closed: false, aborted: false };
  const stream = new WritableStream({
    write(chunk) { state.written += chunk.byteLength; },
    close() { state.closed = true; },
    abort() { state.aborted = true; },
  });
  return { state, stream };
}

test('fallback refuses a declared download over 64 MiB before reading it', async () => {
  const counter = { pulls: 0, cancelled: false };
  await assert.rejects(
    saveResponseToFile(response(body([new Uint8Array(1)], counter), 64 * MiB + 1), 'big.csv'),
    /64 MiB/,
  );
  assert.equal(counter.pulls, 0);
  assert.equal(counter.cancelled, true);
});

test('fallback stops an undeclared stream once it passes 64 MiB', async () => {
  const counter = { pulls: 0, cancelled: false };
  const chunk = new Uint8Array(MiB);
  const chunks = Array.from({ length: 70 }, () => chunk);
  await assert.rejects(saveResponseToFile(response(body(chunks, counter)), 'big.csv'), /64 MiB/);
  assert.ok(counter.pulls <= 66, String(counter.pulls));
  assert.equal(counter.cancelled, true);
});

test('a short or long body aborts the selected file instead of closing it', async () => {
  for (const [sent, declared, words] of [[4, 10, 'bị ngắt'], [10, 4, 'không khớp']]) {
    const file = target();
    await assert.rejects(
      saveResponseToFile(response(body([new Uint8Array(sent)]), declared), 'part.csv', file.stream),
      (error) => error.message.normalize('NFC').includes(words.normalize('NFC')),
    );
    assert.equal(file.state.aborted, true);
    assert.equal(file.state.closed, false);
  }
  const file = target();
  await saveResponseToFile(response(body([new Uint8Array(6)]), 6), 'whole.csv', file.stream);
  assert.deepEqual(file.state, { written: 6, closed: true, aborted: false });
});

const throttled = (retryAfter) => new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } });

test('429 waits follow Retry-After seconds or HTTP dates, clamped to 1-120 s, at most four retries', async () => {
  for (const [header, low, high] of [['3', 3, 3], ['0', 1, 1], ['500', 120, 120]]) {
    timers.waits.length = 0;
    let calls = 0;
    const result = await fetchWithRateLimitRetry('/x', {}, undefined, async () => {
      calls += 1;
      return calls === 1 ? throttled(header) : new Response('ok');
    });
    assert.equal(result.status, 200);
    assert.equal(timers.waits.length, 1);
    assert.ok(timers.waits[0] >= low && timers.waits[0] <= high, header + ' -> ' + timers.waits[0]);
  }
  timers.waits.length = 0;
  const date = new Date(Date.now() + 30_000).toUTCString();
  await fetchWithRateLimitRetry('/x', {}, undefined, async () =>
    timers.waits.length ? new Response('ok') : throttled(date));
  assert.ok(timers.waits[0] > 28 && timers.waits[0] <= 30, String(timers.waits[0]));

  timers.waits.length = 0;
  let calls = 0;
  const last = await fetchWithRateLimitRetry('/x', {}, undefined, async () => { calls += 1; return throttled('1'); });
  assert.equal(last.status, 429);
  assert.equal(calls, 5);
  assert.equal(timers.waits.length, 4);
});

test('aborting during a Retry-After wait rejects with AbortError', async () => {
  timers.hold = true;
  try {
    const controller = new AbortController();
    // Abort after the held timer is registered, so the wait listener handles it.
    const pending = fetchWithRateLimitRetry('/x', { signal: controller.signal },
      () => setTimeout(() => controller.abort(), 0), async () => throttled('60'));
    await assert.rejects(pending, { name: 'AbortError' });
  } finally {
    timers.hold = false;
  }
});

test('5xx responses and network errors are never retried', async () => {
  let calls = 0;
  const failed = await fetchWithRateLimitRetry('/x', {}, undefined, async () => { calls += 1; return new Response(null, { status: 503 }); });
  assert.equal(failed.status, 503);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(
    fetchWithRateLimitRetry('/x', {}, undefined, async () => { calls += 1; throw new TypeError('network down'); }),
    TypeError,
  );
  assert.equal(calls, 1);
});
