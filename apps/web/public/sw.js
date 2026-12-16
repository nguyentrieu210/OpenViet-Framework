// Never cache API calls, authenticated pages, downloads, or OIDC callbacks.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !['/', '/app', '/apps', '/cloud', '/work'].includes(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenViệt · Ngoại tuyến</title><style>body{color-scheme:light dark;font:16px/1.5 system-ui;margin:15vh auto;max-width:26rem;padding:24px}a{color:#156be0}</style><h1>OpenViệt</h1><p>Đang ngoại tuyến. Kết nối lại mạng để tiếp tục làm việc.</p><a href="/assets/project113v1.html">Mở dự án đã tải</a> · <a href="">Thử lại</a></html>',
    {status:503,headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"}}
  )));
});

// Cache only the two public viewer assets. Authorised data never goes into Cache Storage.
const shell=['/assets/offline-map-112v1.html','/assets/offline-map-112v1.js'];
const cacheName='ovg-offline-112-v1';
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(shell)).catch(()=>{})));
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==self.location.origin||u.search||!shell.includes(u.pathname))return;
 e.respondWith((async()=>{
  const c=await caches.open(cacheName);
  try{const r=await fetch(e.request);if(r.ok&&!r.redirected&&r.headers.get('content-type')?.includes(u.pathname.endsWith('.js')?'javascript':'html')){
   await c.put(u.pathname,r.clone()).catch(()=>{});return r}
   return await c.match(u.pathname)||r
  }catch{return await c.match(u.pathname)||Response.error()}
 })())
});

// Only immutable application files. Never accept arbitrary query strings or API routes.
const projectFiles=['project113v1.html','project113v1.js','store113v1.js','project113v1.wasm'].map(n=>'/assets/'+n);
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||url.search||!projectFiles.includes(url.pathname))return;
 event.respondWith(caches.open('ovg-113-v1').then(async cache=>await cache.match(url.pathname)||(url.pathname.endsWith('project113v1.wasm')?await (await caches.open('ovg-114-v1')).match(url.pathname):null)||fetch(event.request)));
});
self.addEventListener('message',event=>{
 if(event.data==='project113')event.ports[0]?.postMessage('ready');
});

// Only versioned, public renderer assets; project bytes remain in encrypted IndexedDB.
const project114Files=['project114v1.html','project114v1.js','store114v1.js'].map(n=>'/assets/'+n);
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||url.search||!project114Files.includes(url.pathname))return;
 event.respondWith(caches.open('ovg-114-v1').then(async cache=>await cache.match(url.pathname)||fetch(event.request)));
});
self.addEventListener('message',event=>{
 if(event.data==='project114')event.ports[0]?.postMessage('ready');
});
