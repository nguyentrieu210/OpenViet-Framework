// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from OpenVietGIS 51d946f apps/frontend/src/google-popup.ts.
import type { LoginMfa } from './rauthy';

export type GooglePopupResult =
  | { kind: 'authorization'; location: string; appState: string }
  | { kind: 'mfa'; mfa: LoginMfa };

export async function googleInPopup(
  start: (popup: Window, channelName: string, operationSignal: AbortSignal) => Promise<void>, signal: AbortSignal,
): Promise<GooglePopupResult> {
  signal.throwIfAborted();
  if (!window.BroadcastChannel) throw new Error('popup_unavailable');
  const channelName = `openviet-google-${crypto.randomUUID()}`;
  const channel = new BroadcastChannel(channelName);
  const popup = window.open('about:blank', '_blank', 'popup,width=480,height=680');
  if (!popup) {
    channel.close();
    throw new Error('popup_blocked');
  }
  popup.opener = null;
  popup.document.title = 'OpenViet';
  const controller = new AbortController();
  const stop = () => controller.abort(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  let succeeded = false;
  let timer = 0;
  let closedTimer = 0;
  let abort = () => {};
  try {
    const result = new Promise<GooglePopupResult>((resolve, reject) => {
      abort = () => reject(new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      timer = window.setTimeout(() => reject(new Error('google_expired')), 300_000);
      closedTimer = window.setInterval(() => {
        if (popup.closed) reject(new Error('google_cancelled'));
      }, 500);
      channel.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!data || typeof data !== 'object') return;
        const message = data as { type?: unknown; error?: unknown; result?: GooglePopupResult };
        if (message.type !== 'openviet-google-result') return;
        if (typeof message.error === 'string') reject(new Error(message.error));
        else if (message.result?.kind === 'authorization' || message.result?.kind === 'mfa') resolve(message.result);
      };
    });
    const [value] = await Promise.all([result, start(popup, channelName, controller.signal)]);
    signal.throwIfAborted();
    succeeded = true;
    return value;
  } finally {
    if (!succeeded) controller.abort();
    signal.removeEventListener('abort', stop);
    window.clearTimeout(timer);
    window.clearInterval(closedTimer);
    signal.removeEventListener('abort', abort);
    channel.close();
    popup.close();
  }
}

export function finishGooglePopup(channelName: string, result: GooglePopupResult | { error: string }): void {
  if (!/^openviet-google-[0-9a-f-]{36}$/.test(channelName)) throw new Error('google_expired');
  const channel = new BroadcastChannel(channelName);
  channel.postMessage({ type: 'openviet-google-result', ...('error' in result ? result : { result }) });
  channel.close();
  window.close();
}
