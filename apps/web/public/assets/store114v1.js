const enc = new TextEncoder(),
  dec = new TextDecoder();
function check(ok, msg = "Bản tải thiếu dữ liệu hoặc đã thay đổi.") {
  if (!ok) throw Error(msg);
}
export async function createStore() {
  const {
    instance: { exports: w },
  } = await WebAssembly.instantiate(
    await (await fetch("/assets/project113v1.wasm")).arrayBuffer(),
  );
  const keys = new Map(),
    rows = new Map();
  let next = 1;
  const key = (layer, id) => JSON.stringify([layer, id]);
  function put(layer, f) {
    const k = key(layer, f.id),
      h = keys.get(k) ?? next++,
      bytes = enc.encode(JSON.stringify(f.geometry)),
      ptr = w.reserve(bytes.length);
    new Uint8Array(w.memory.buffer, ptr, bytes.length).set(bytes);
    check(w.put(h), "Hình học ngoài phạm vi EPSG:4326 hoặc chưa hỗ trợ.");
    keys.set(k, h);
    rows.set(h, { layer, id: f.id, properties: f.properties, h });
    return h;
  }
  function geometry(h) {
    return JSON.parse(
      dec.decode(new Uint8Array(w.memory.buffer, w.get(h), w.size(h))),
    );
  }
  function query(...bounds) {
    const n = w.query(...bounds);
    return Array.from(new Uint32Array(w.memory.buffer, w.hits(), n), (h) =>
      rows.get(h),
    );
  }
  function erase(layer, id) {
    const k = key(layer, id),
      h = keys.get(k);
    if (h) {
      w.erase(h);
      keys.delete(k);
      rows.delete(h);
    }
  }
  return {
    put,
    geometry,
    query,
    erase,
    rows,
    find: (layer, id) => rows.get(keys.get(key(layer, id))),
  };
}
let db;
async function tx(action, write = false) {
  db ??= await new Promise((resolve, reject) => {
    const r = indexedDB.open("ovg-114-v1", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("data");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return new Promise((resolve, reject) => {
    const t = db.transaction("data", write ? "readwrite" : "readonly"),
      req = action(t.objectStore("data"));
    t.oncomplete = () => resolve(req.result);
    t.onabort = () => reject(t.error);
  });
}
const read = (k) => tx((s) => s.get(k));
const remove = (id) =>
  tx((s) => s.delete(IDBKeyRange.bound(id + ":", id + ":\uffff")), true);
export async function copies() {
  return (await tx((s) => s.getAllKeys()))
    .filter((k) => k.endsWith(":manifest"))
    .map((k) => k.split(":")[0]);
}
const lock = (id, fn) => navigator.locks.request("ovg113:" + id, fn);
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
async function vault(id, pass, salt) {
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const params = (name, iv) => ({
    name: "AES-GCM",
    iv,
    additionalData: enc.encode(id + ":" + name),
  });
  async function save(name, value) {
    const iv = rnd(12),
      data = await crypto.subtle.encrypt(
        params(name, iv),
        key,
        enc.encode(JSON.stringify(value)),
      );
    await tx((s) => s.put({ iv, data, salt }, id + ":" + name), true);
  }
  async function load(name) {
    const r = await read(id + ":" + name);
    check(r);
    try {
      return JSON.parse(
        dec.decode(
          await crypto.subtle.decrypt(params(name, r.iv), key, r.data),
        ),
      );
    } catch {
      throw Error("Sai mật khẩu hoặc bản tải bị hỏng.");
    }
  }
  return { load, save };
}
async function unlock(id, pass) {
  const m = await read(id + ":manifest");
  check(m);
  const v = await vault(id, pass, m.salt);
  return { ...v, manifest: await v.load("manifest") };
}
export const discard = (id, pass) =>
  lock(id, async () => {
    await unlock(id, pass);
    await remove(id);
  });
export const assets = [
  "project114v1.html",
  "project114v1.js",
  "store114v1.js",
  "project113v1.wasm",
].map((n) => "/assets/" + n);
export async function prepare() {
  check(
    navigator.locks && navigator.serviceWorker && crypto.subtle,
    "Cần HTTPS, Web Locks và Service Worker.",
  );
  const reg = await navigator.serviceWorker.register("/sw.js", {
    updateViaCache: "none",
  });
  await reg.update();
  await navigator.serviceWorker.ready;
  const cache = await caches.open("ovg-114-v1");
  await cache.addAll(assets);
  for (const path of assets) {
    const r = await cache.match(path);
    check(
      r?.ok &&
        !r.redirected &&
        r.headers
          .get("content-type")
          ?.includes(
            path.endsWith("wasm")
              ? "wasm"
              : path.endsWith("js")
                ? "javascript"
                : "html",
          ),
      "Không lưu được ứng dụng ngoại tuyến.",
    );
  }
  for (let i = 0; i < 10; i++) {
    const channel = new MessageChannel();
    const ok = await new Promise((resolve) => {
      channel.port1.onmessage = (e) => resolve(e.data === "ready");
      reg.active?.postMessage("project114", [channel.port2]);
      setTimeout(() => resolve(false), 300);
    });
    channel.port1.close();
    if (ok) return;
  }
  throw Error("Hãy tải lại để cập nhật ứng dụng ngoại tuyến.");
}
const allowed = (l) => l.readable && l.canExport && l.processable;
export async function download(
  client,
  scope,
  base,
  owner,
  title,
  pass,
  signal,
  progress,
) {
  check(pass.length >= 12, "Dùng mật khẩu riêng từ 12 ký tự.");
  await prepare();
  const id = crypto.randomUUID(),
    v = await vault(id, pass, rnd(16)),
    store = await createStore();
  const { layers } = await client.catalog(scope, signal);
  check(
    layers.length &&
      new Set(layers.map((l) => l.id)).size === layers.length &&
      base.config.layers.every((r) => layers.some((l) => l.id === r.layer_id)),
    "Danh mục thiếu lớp.",
  );
  for (const l of layers)
    check(allowed(l), "Cần quyền đọc, xuất và lớp sẵn sàng · " + l.name);
  let pages = 0,
    total = 0;
  try {
    for (const l of layers) {
      let after,
        count = 0;
      do {
        signal.throwIfAborted();
        const page = await client.features(scope, l, after, signal, true);
        for (const f of page.features) {
          check(!store.find(l.id, f.id));
          store.put(l.id, f);
          count++;
          total++;
        }
        await v.save("page" + pages++, {
          layer: l.id,
          features: page.features,
        });
        progress(l.name + " · " + count + " / " + (l.featureCount ?? "?"));
        after = page.next;
        if (after)
          check(page.features.length && after === page.features.at(-1).id);
      } while (after);
      check(l.featureCount == null || l.featureCount === count);
    }
    const [live, cat] = await Promise.all([
      client.readMap(scope, signal),
      client.catalog(scope, signal),
    ]);
    check(
      live.id === base.id &&
        live.revision === base.revision &&
        JSON.stringify(cat.layers) === JSON.stringify(layers),
      "Dự án hoặc quyền đã đổi. Tải lại.",
    );
    signal.throwIfAborted();
    await v.save("journal", { stamp: crypto.randomUUID(), batches: [] });
    await v.save("manifest", {
      base,
      owner,
      title,
      layers,
      total,
      pages,
      date: new Date().toISOString(),
    });
    return { id, total, count: layers.length };
  } catch (e) {
    await remove(id).catch(() => {});
    throw e;
  }
}
export async function openCopy(id, pass) {
  const v = await unlock(id, pass),
    { layers, pages, total } = v.manifest,
    store = await createStore();
  for (let i = 0; i < pages; i++) {
    const { layer, features } = await v.load("page" + i);
    for (const f of features) store.put(layer, f);
  }
  check(store.rows.size === total);
  let journal = await v.load("journal");
  for (const b of journal.batches)
    for (const item of b.items) store.put(b.layer, item.feature);
  async function edit(layer, f) {
    return lock(id, async () => {
      const fresh = await v.load("journal");
      check(
        fresh.stamp === journal.stamp,
        "Bản tải đã đổi ở tab khác. Mở lại.",
      );
      const l = layers.find((r) => r.id === layer),
        old = store.find(layer, f.id);
      check(old && l);
      let b = fresh.batches.find((r) => r.layer === layer);
      if (!b) {
        b = { layer, id: crypto.randomUUID(), items: [] };
        fresh.batches.push(b);
      }
      check(!b.sent, "Lô đã gửi. Đồng bộ xong rồi tải bản mới.");
      let item = b.items.find((i) => i.feature.id === f.id);
      const shape = store.geometry(old.h);
      const attr =
          JSON.stringify(old.properties) !== JSON.stringify(f.properties),
        geom = JSON.stringify(shape) !== JSON.stringify(f.geometry);
      check(
        !attr ||
          (l.canAttributes &&
            f.properties &&
            Object.keys(f.properties).length === l.fields.length &&
            l.fields.every((x) => Object.hasOwn(f.properties, x.id))),
        "Kiểm tra trường và quyền sửa.",
      );
      check(
        !geom ||
          (l.canGeometry &&
            l.nativeCrs === 4326 &&
            f.geometry?.type === l.geometryType),
        "Không thể đổi kiểu hình học hoặc hệ tọa độ.",
      );
      if (!attr && !geom) return;
      if (!item) {
        item = { bits: 0 };
        b.items.push(item);
      }
      item.bits |= (attr ? 1 : 0) | (geom ? 2 : 0);
      item.feature = f;
      check(
        b.items.length <= 100 &&
          enc.encode(JSON.stringify(b.items)).length <= 4000000,
        "Lô đầy. Hãy đồng bộ.",
      );
      fresh.stamp = crypto.randomUUID();
      store.put(layer, f);
      try {
        await v.save("journal", fresh);
        journal = fresh;
      } catch (e) {
        store.put(layer, { ...old, geometry: shape });
        throw e;
      }
    });
  }
  return { store, edit, ...v.manifest };
}
export const sync = (client, scope, owner, id, pass, signal) =>
  lock(id, async () => {
    const v = await unlock(id, pass),
      { base, layers } = v.manifest;
    check(
      v.manifest.owner === owner &&
        base.organizationId === scope.organizationId &&
        base.projectId === scope.projectId,
      "Sai tài khoản hoặc dự án.",
    );
    const j = await v.load("journal");
    let count = 0;
    const persist = () => {
      j.stamp = crypto.randomUUID();
      return v.save("journal", j);
    };
    for (const b of j.batches) {
      if (b.done) continue;
      const l = layers.find((x) => x.id === b.layer),
        live = (await client.catalog(scope, signal)).layers.find(
          (x) => x.id === b.layer,
        );
      check(
        live &&
          allowed(live) &&
          live.sourceId === l.sourceId &&
          live.schemaRevision === l.schemaRevision,
        "Nguồn, cấu trúc hoặc quyền đã đổi · " + l.name,
      );
      if (b.sent) {
        check(
            (await client.deltaReceipt(
              live,
              b.id,
              l.contentRevision,
              b.items,
              signal,
            )),
          "Chưa xác nhận biên nhận · " + l.name + " · không tự gửi lại; giữ bản sửa trên máy.",
        );
      } else {
        check(live.contentRevision === l.contentRevision, "Xung đột · " + l.name + " · giữ bản sửa trên máy.");
        b.sent = true;
        await persist();
        await client.sendDelta(live, b.id, b.items, signal);
      }
      b.done = true;
      await persist();
      count += b.items.length;
    }
    return count;
  });
