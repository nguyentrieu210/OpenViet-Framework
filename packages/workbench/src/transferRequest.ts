/** Retry admission throttling without replaying failures whose writes may have committed. */
export async function fetchWithRateLimitRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  onWait?: (seconds: number) => void,
  send: typeof fetch = fetch,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    init.signal?.throwIfAborted();
    const response = await send(input, init);
    if (response.status !== 429 || attempt >= 4) return response;
    const raw = response.headers.get('Retry-After');
    const numeric = raw === null ? NaN : Number(raw);
    const delay = Number.isFinite(numeric) ? numeric : raw ? (Date.parse(raw) - Date.now()) / 1000 : 60;
    const seconds = Math.max(1, Math.min(120, Number.isFinite(delay) ? delay : 60));
    await response.body?.cancel();
    onWait?.(seconds);
    await new Promise<void>((resolve, reject) => {
      const signal = init.signal;
      if (signal?.aborted) { reject(new DOMException('Đã dừng tác vụ', 'AbortError')); return; }
      const abort = () => { window.clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new DOMException('Đã dừng tác vụ', 'AbortError')); };
      const timer = window.setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, seconds * 1000);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}
