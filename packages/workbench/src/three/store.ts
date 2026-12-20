import { DriveError, transferParts, type DriveCall } from '../components/driveTransfer';
import type { Source } from './engine';
type Meta = Omit<Source, 'files'> & { files: { name: string; size: number; key: string }[] };
type Snapshot = { version: string; layers: Meta[] };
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
        l.files.length > 128 ||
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
    async function push() {
      const s = await current();
      if (!s.version) return;
      const { items, part, max } = await list();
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
      await upload(new File([JSON.stringify(s)], manifest, { type: 'application/json' }));
      const next = await list();
      if (!next.items.some((i) => i.name === manifest)) throw Error('Chưa xác minh được bản Cloud.');
    }
    async function pull() {
      const { items } = await list();
      const latest = items
        .filter((i) => /^ov3d-[a-f0-9-]{36}\.json$/.test(i.name) && i.size < 1024 ** 2)
        .sort((a, b) => b.modified.localeCompare(a.modified))[0];
      if (!latest) throw Error('Chưa có bản 3D riêng tư.');
      async function read(name: string) {
        const item = items.find((i) => i.name === name);
        if (!item) throw Error('Thiếu tệp Cloud.');
        return (await call('/' + encodeURIComponent(item.id) + '/download', signal)).blob();
      }
      return files(JSON.parse(await (await read(latest.name)).text()), read);
    }
    return { push, pull };
  }
  return { scope, restore, save, remote };
}
