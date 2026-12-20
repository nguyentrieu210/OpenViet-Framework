import { DriveError, transferParts, type DriveCall } from '../components/driveTransfer';
import type { Source } from './engine';
type Meta = Omit<Source, 'files'> & { files: { name: string; size: number; key: string }[] };
type Snapshot = { version: string; layers: Meta[] };
// Merge immutable layer IDs against the last acknowledged private snapshot.
// Edits to separate fields commute. Concurrent edits to the same field,
// and delete-versus-edit, leave both snapshots intact for manual resolution.
export function reconcile(base: Meta[], local: Meta[], remote: Meta[]) {
  const eq = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const lookup = (list: Meta[]) => new Map(list.map((l) => [l.id, l]));
  const b = lookup(base),
    a = lookup(local),
    r = lookup(remote);
  const result: Meta[] = [];
  for (const id of new Set([...a.keys(), ...r.keys()])) {
    const old = b.get(id),
      ours = a.get(id),
      theirs = r.get(id);
    if (eq(ours, theirs) || eq(old, theirs)) {
      if (ours) result.push(ours);
      continue;
    }
    if (eq(old, ours)) {
      if (theirs) result.push(theirs);
      continue;
    }
    if (!old || !ours || !theirs || !eq(ours.files, theirs.files) || ours.epsg !== theirs.epsg)
      throw Error('Xung đột lớp 3D. Đã giữ hai phiên bản.');
    const pick = <T>(x: T, y: T, z: T) => {
      if (x === y || y === z) return x;
      if (x === z) return y;
      throw Error('Xung đột thuộc tính lớp. Đã giữ hai phiên bản.');
    };
    result.push({
      ...ours,
      visible: pick(ours.visible, theirs.visible, old.visible),
      opacity: pick(ours.opacity, theirs.opacity, old.opacity),
    });
  }
  if (result.length > 24 || new Set(result.map((l) => l.epsg)).size > 1)
    throw Error('Không thể hợp nhất cảnh khác hệ hoặc quá 24 lớp.');
  return result;
}
type Item = {
  name: string;
  id: string;
  owned: boolean;
  trashed: boolean;
  readers: string[];
  organization: boolean;
  size: number;
  modified: string;
};
async function write(dir: FileSystemDirectoryHandle, key: string, blob: Blob) {
  const out = await (await dir.getFileHandle(key, { create: true })).createWritable();
  try {
    await out.write(blob);
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
}
const keyOf = (id: string, i: number) => 'ov3d-' + id + '-' + i + '.bin';
export async function storage(owner: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(owner));
  const scope = 'ov3d-' + Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(scope, { create: true });
  let version = '';
  async function current(): Promise<Snapshot> {
    try {
      return JSON.parse(await (await (await dir.getFileHandle('scene.json')).getFile()).text());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return { version: '', layers: [] };
      throw e;
    }
  }
  async function files(s: Snapshot, read: (k: string) => Promise<Blob>) {
    if (!Array.isArray(s.layers) || s.layers.length > 24) throw Error('Danh sách lớp không hợp lệ.');
    const sources: Source[] = [];
    for (const l of s.layers) {
      if (
        !/^[a-f0-9-]{36}$/.test(l.id) ||
        !Array.isArray(l.files) ||
        !l.files.length ||
        l.files.length > 4096 ||
        !Number.isInteger(l.epsg) ||
        typeof l.visible !== 'boolean' ||
        !(l.opacity >= 0 && l.opacity <= 1)
      )
        throw Error('Lớp không hợp lệ.');
      const data: File[] = [];
      for (const [i, f] of l.files.entries()) {
        if (f.key !== keyOf(l.id, i) || typeof f.name !== 'string') throw Error('Sai khóa tệp.');
        const b = await read(f.key);
        if (b.size !== f.size) throw Error('Sai kích thước nguồn.');
        data.push(new File([b], f.name));
      }
      sources.push({ ...l, files: data });
    }
    return sources;
  }
  const get = async (k: string) => (await dir.getFileHandle(k)).getFile();
  async function restore() {
    const s = await current();
    version = s.version;
    return files(s, get);
  }
  async function save(layers: Source[]) {
    return navigator.locks.request(scope, async () => {
      const old = await current();
      if (old.version !== version) throw Error('Cảnh đã thay đổi ở tab khác. Tải lại trước khi lưu.');
      const s: Snapshot = { version: crypto.randomUUID(), layers: [] };
      for (const { files, id, visible, opacity, epsg } of layers) {
        const meta = files.map((f, i) => ({ name: f.name, size: f.size, key: keyOf(id, i) }));
        if (!old.layers.some((l) => l.id === id))
          for (const [i, f] of files.entries()) await write(dir, meta[i].key, f);
        s.layers.push({ files: meta, id, visible, opacity, epsg });
      }
      await write(dir, 'scene.json', new Blob([JSON.stringify(s)]));
      version = s.version;
      for (const l of old.layers)
        if (!layers.some((x) => x.id === l.id))
          for (const f of l.files) await dir.removeEntry(f.key).catch(() => {});
    });
  }
  function remote(token: string, signal: AbortSignal) {
    const call: DriveCall = async (path, signal, init = {}) => {
      if (!token) throw Error('Cần đăng nhập Cloud.');
      const r = await fetch('/api/cloud/drive' + path, {
        ...init,
        signal,
        redirect: 'error',
        cache: 'no-store',
        mode: 'same-origin',
        headers: { ...init.headers, Authorization: 'Bearer ' + token },
      });
      if (!r.ok) throw new DriveError('Cloud HTTP ' + r.status, r.status);
      return r;
    };
    async function list() {
      const result = await (await call('', signal)).json();
      const items: Item[] = result.items.filter(
        (i: Item) => i.owned && !i.trashed && !i.organization && !i.readers?.length && i.name.startsWith('ov3d-'),
      );
      return { items, part: result.part_bytes, max: result.max_bytes };
    }
    const latest = (items: Item[]) =>
      items
        .filter((i) => /^ov3d-[a-f0-9-]{36}\.json$/.test(i.name) && i.size < 8 * 1024 ** 2)
        .sort((a, b) => b.modified.localeCompare(a.modified) || b.name.localeCompare(a.name))[0];
    async function download(items: Item[], name: string) {
      const item = items.find((i) => i.name === name);
      if (!item) throw Error('Thiếu tệp Cloud.');
      const blob = await (await call('/' + encodeURIComponent(item.id) + '/download', signal)).blob();
      if (blob.size !== item.size) throw Error('Phiên bản Cloud đã thay đổi.');
      return blob;
    }
    async function marker() {
      try {
        return JSON.parse(await (await get('ack.json')).text()) as Snapshot;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'NotFoundError') return { version: '', layers: [] };
        throw e;
      }
    }
    async function push() {
      const s = await current();
      if (!s.version) return;
      const acknowledged = await marker();
      const { items, part, max } = await list();
      const head = latest(items);
      const previous = head?.name;
      if (
        head &&
        head.name !== 'ov3d-' + acknowledged.version + '.json' &&
        head.name !== 'ov3d-' + s.version + '.json'
      ) {
        const remote: Snapshot = JSON.parse(await (await download(items, head.name)).text());
        const merged = reconcile(acknowledged.layers, s.layers, remote.layers);
        if (JSON.stringify(s.layers) !== JSON.stringify(merged)) {
          const localKeys = new Set(s.layers.flatMap((l) => l.files.map((f) => f.key)));
          const sources = await files({ version: remote.version, layers: merged }, (k) =>
            localKeys.has(k) ? get(k) : download(items, k),
          );
          signal.throwIfAborted();
          if ((await current()).version !== s.version) throw Error('Đã thay đổi cảnh. Thử đồng bộ lại.');
          return {
            sources,
            ack: async () => {
              signal.throwIfAborted();
              await write(dir, 'ack.json', new Blob([JSON.stringify(remote)]));
            },
          };
        }
      }
      async function upload(file: File) {
        const found = items.find((i) => i.name === file.name);
        if (found) {
          if (found.size !== file.size) throw Error('Xung đột tệp Cloud.');
          return;
        }
        if (file.size > max) throw Error('Vượt dung lượng Cloud.');
        const operation = crypto.randomUUID();
        if (part)
          await transferParts(
            { file, parent: null, operation },
            part,
            scope,
            call,
            signal,
            { current: false },
            () => {},
          );
        else
          await call('?operation=' + operation, signal, {
            method: 'POST',
            headers: { 'Content-Type': file.type, 'x-filename-utf8': encodeURIComponent(file.name) },
            body: file,
          });
      }
      for (const l of s.layers)
        for (const f of l.files)
          await upload(new File([await get(f.key)], f.key, { type: 'application/octet-stream' }));
      const manifest = 'ov3d-' + s.version + '.json';
      if (latest((await list()).items)?.name !== previous) throw Error('Cloud vừa thay đổi. Thử đồng bộ lại.');
      await upload(new File([JSON.stringify(s)], manifest, { type: 'application/json' }));
      const next = await list();
      if (latest(next.items)?.name !== manifest) throw Error('Cloud đang thay đổi. Giữ cả hai phiên bản.');
      await write(dir, 'ack.json', new Blob([JSON.stringify(s)]));
    }
    async function pull() {
      const { items } = await list();
      const head = latest(items);
      if (!head) throw Error('Chưa có bản 3D riêng tư.');
      const snapshot: Snapshot = JSON.parse(await (await download(items, head.name)).text());
      return files(snapshot, (k) => download(items, k));
    }
    return { push, pull };
  }
  return { scope, restore, save, remote };
}
