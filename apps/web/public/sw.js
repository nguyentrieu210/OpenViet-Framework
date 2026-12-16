// Never cache API calls, authenticated pages, downloads, or OIDC callbacks.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !['/', '/app', '/apps', '/cloud', '/work'].includes(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenViệt · Ngoại tuyến</title><style>body{color-scheme:light dark;font:16px/1.5 system-ui;margin:15vh auto;max-width:26rem;padding:24px}a{color:#156be0}</style><h1>OpenViệt</h1><p>Đang ngoại tuyến. Kết nối lại mạng để tiếp tục làm việc.</p><a href="">Thử lại</a></html>',
    {status:503,headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"}}
  )));
});
