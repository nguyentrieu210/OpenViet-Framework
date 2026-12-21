// Static, sandboxed CAD and 3D tabs. Only the host and this specific tab exchange UI events.
(() => {
  const id = document.querySelector('meta[name="openviet-app"]')?.content;
  if (id !== 'openviet_cad' && id !== 'openviet_3d') return;
  const base = new URL(document.baseURI);
  if (id === 'openviet_cad' && self.origin === 'null') {
    // A sandboxed document cannot create a URL worker directly. A data module
    // can import the fixed CORS-enabled parser, including its sibling WASM.
    const parser = new URL('ocs-parse-worker.js?v=7', base);
    const entry = 'data:text/javascript,' + encodeURIComponent('import ' + JSON.stringify(parser.href) + ';');
    const NativeWorker = window.Worker;
    let warm, expiry;
    const discard = () => {
      clearTimeout(expiry);
      warm?.terminate();
      warm = undefined;
    };
    // Prepare the fixed decoder while the user picks a drawing. Never reuse a worker with document data.
    function prepare() {
      if (warm || !active || (navigator.deviceMemory || 4) < 4 || navigator.connection?.saveData) return;
      try {
        warm = new NativeWorker(entry,{type:'module', credentials:'omit'});
        warm.addEventListener('error',discard,{once:true});
        expiry = setTimeout(discard,30000);
      } catch { discard(); }
    }
    addEventListener('dragenter',prepare);
    addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='o')prepare()});
    addEventListener('click',e=>{if(e.target?.type==='file')prepare()},true);
    addEventListener('pagehide',discard);
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        if (new URL(url, base).href !== parser.href || options?.type !== 'module') {
          throw new TypeError('Unknown CAD worker');
        }
        if (warm) {
          const worker = warm;
          worker.removeEventListener('error',discard);
          warm = undefined;
          clearTimeout(expiry);
          return worker;
        }
        super(entry, {...options, credentials: 'omit'});
      }
    };
  }
  if (parent === window || self.origin !== 'null') return;
  const protocol = 'openviet.workspace.v1';
  const send = type => parent.postMessage({protocol, id, type}, base.origin);
  let active = false, acknowledged = false;
  addEventListener('message', event => {
    const data = event.data;
    if (event.source !== parent || event.origin !== base.origin || data?.protocol !== protocol ||
        data.id !== id || data.type !== 'state') return;
    acknowledged = true;
    active = data.active === true;
    if (active) dispatchEvent(new Event('resize'));
  });
  addEventListener('keydown', event => {
    if (!active || event.isComposing || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    send('palette');
  }, true);
  send('ready');
  addEventListener('load', () => { if (!acknowledged) send('ready'); }, {once:true});
})();
