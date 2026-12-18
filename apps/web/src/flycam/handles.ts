import { orderedFlight, photoName, type Photo, type Ref, type Saved } from './photos';

// SPEC 117: the File System Access API of Chromium. Callers check canChoose first; the other
// browsers keep the file inputs.
type Pickers = {
  showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle>;
};
type Readable = FileSystemHandle & {
  queryPermission(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'read' }): Promise<PermissionState>;
};
export type Picked = { files: File[]; refs: Map<File, Ref> };
export type Found = { file: File; ref?: Ref };

// What a saved photo list still needs before it runs: permission on `ask`, or the photos picked again.
export class Missing extends Error {
  rows: Saved[];
  ask: FileSystemHandle[];
  constructor(message: string, rows: Saved[], ask: FileSystemHandle[] = []) {
    super(message);
    this.rows = rows;
    this.ask = ask;
  }
}
const listed = (names: string[]) =>
  names.slice(0, 5).join(', ') + (names.length > 5 ? ' và ' + (names.length - 5) + ' ảnh khác' : '');

// SPEC 117 FR-1172: a photo kept without its bytes: name, place, size and time.
export function bare({ file, ...p }: Photo): Saved {
  const ref = p.ref ?? {
    path: file.webkitRelativePath.split('/').slice(1).join('/') || file.name,
    size: file.size,
    modified: file.lastModified,
  };
  return { ...p, name: p.name || file.name, ref };
}

export const canChoose = (folder: boolean) =>
  typeof (window as unknown as Pickers)[folder ? 'showDirectoryPicker' : 'showOpenFilePicker'] === 'function';

// SPEC 117 FR-1171: the files under each handle with their reference; a folder in path order, as
// orderedFlight sorts a folder input.
export async function collect(handles: FileSystemHandle[]): Promise<Picked> {
  const out: Picked = { files: [], refs: new Map() };
  async function walk(h: FileSystemHandle, root: FileSystemHandle, path: string, into: File[]) {
    if (h.kind === 'file') {
      const file = await (h as FileSystemFileHandle).getFile();
      into.push(file);
      out.refs.set(file, { root, path, size: file.size, modified: file.lastModified });
    } else
      for await (const child of (h as FileSystemDirectoryHandle).values())
        await walk(child, root, (path && path + '/') + child.name, into);
  }
  for (const h of handles) {
    const found: File[] = [];
    await walk(h, h, h.kind === 'file' ? h.name : '', found);
    out.files.push(...orderedFlight(found, h.kind === 'directory', (f) => out.refs.get(f)!.path));
  }
  return out;
}

// Undefined when the user cancels the picker.
export async function choose(folder: boolean) {
  const w = window as unknown as Pickers;
  try {
    return await collect(
      folder
        ? [await w.showDirectoryPicker!({ mode: 'read' })]
        : await w.showOpenFilePicker!({ multiple: true, types: [{ description: 'Ảnh JPEG', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } }] }),
    );
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return;
    throw e;
  }
}

// getAsFileSystemHandle only works during the drop event, so the caller starts it there for every
// item. Undefined when an item has no handle: the caller adds the plain files.
export async function dropped(pending: Promise<FileSystemHandle | null>[]) {
  const handles = await Promise.all(pending.map((p) => p.catch(() => null)));
  return handles.every(Boolean) ? collect(handles as FileSystemHandle[]) : undefined;
}

// SPEC 117 FR-1173: requestPermission needs the user's click; each root is asked once. One answer
// may grant every handle (Chrome's restore prompt), so only roots still waiting are asked. Once the
// click's activation has lapsed the rest throw SecurityError: they stay for the next click.
// shortcut: photos picked through Chọn ảnh are one root each, so this may still take a few clicks;
// not tried in a headed Chrome after a restart (headless cannot show the prompt).
export async function grant(roots: FileSystemHandle[]) {
  for (const root of roots) {
    const r = root as Readable;
    if ((await r.queryPermission({ mode: 'read' })) !== 'prompt') continue;
    if (await r.requestPermission({ mode: 'read' }).then(() => false, (e) => e?.name === 'SecurityError')) break;
  }
}

async function read(root: FileSystemHandle, path: string) {
  if (root.kind === 'file') return (root as FileSystemFileHandle).getFile();
  const parts = path.split('/');
  let dir = root as FileSystemDirectoryHandle;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(parts.at(-1)!)).getFile();
}

// One hash.worker.ts for a batch, one file at a time: hashing stays off the page. Tests pass `given`.
function hasher(given?: (file: File) => Promise<string>): [(file: File) => Promise<string>, () => void] {
  if (given) return [given, () => {}];
  let worker: Worker | undefined;
  const sum = (file: File) =>
    new Promise<string>((resolve, reject) => {
      worker ??= new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.sum));
      worker.onerror = (e) => {
        e.preventDefault();
        reject(Error(e.message));
      };
      worker.postMessage(file);
    });
  return [sum, () => worker?.terminate()];
}

// SPEC 117 FR-1173: the file of every saved photo. Old autosaves and copied photos carry their
// bytes; `chosen` holds photos picked again; the rest are read through their reference: a
// different size, or a different time and SHA-256, means the photo changed.
export async function linked(rows: Saved[], chosen: Found[] = [], sum?: (file: File) => Promise<string>) {
  const [hash, close] = hasher(sum);
  const states = new Map<FileSystemHandle, Promise<PermissionState>>(),
    ask = new Set<FileSystemHandle>();
  const out: Found[] = [],
    changed: string[] = [],
    lost: string[] = [];
  try {
    for (const [i, row] of rows.entries()) {
      const root = row.ref?.root as Readable | undefined;
      if (chosen[i] || row.file) out.push(chosen[i] ?? { file: row.file!, ref: row.ref });
      else if (!root) lost.push(photoName(row));
      else {
        // A handle on a removed drive or share can reject; its photos are then read and named as lost.
        if (!states.has(root)) states.set(root, root.queryPermission({ mode: 'read' }).catch(() => 'denied' as PermissionState));
        if ((await states.get(root)) === 'prompt') {
          ask.add(root);
          continue;
        }
        // Denied, deleted, renamed or on a drive that is gone.
        const file = await read(root, row.ref!.path).catch(() => undefined);
        if (!file) lost.push(photoName(row));
        else if (file.size !== row.ref!.size || (file.lastModified !== row.ref!.modified && (await hash(file).catch(() => '')) !== row.sha256))
          changed.push(photoName(row));
        else out.push({ file, ref: row.ref });
      }
    }
  } finally {
    close();
  }
  if (ask.size) throw new Missing('Cho phép trình duyệt đọc ảnh gốc để chạy tiếp.', rows, [...ask]);
  if (changed.length || lost.length)
    throw new Missing(
      [changed.length && 'Ảnh đã thay đổi: ' + listed(changed), lost.length && 'Không đọc được ảnh: ' + listed(lost)]
        .filter(Boolean)
        .join('. ') + '. Chọn lại thư mục ảnh gốc.',
      rows,
    );
  return out;
}

// SPEC 117 FR-1173: photos picked again, by relative path and then by name, only with the same
// SHA-256. Rows that carry their bytes need nothing. DJI names restart in every flight folder, so
// every file of a name is tried; each file is hashed at most once.
export async function match(rows: Saved[], picked: Picked, sum?: (file: File) => Promise<string>) {
  const [hash, close] = hasher(sum);
  const path = (f: File) => picked.refs.get(f)?.path ?? (f.webkitRelativePath.split('/').slice(1).join('/') || f.name);
  const byPath = new Map(picked.files.map((f) => [path(f), f])),
    byName = new Map<string, File[]>(),
    sums = new Map<File, string>();
  for (const f of picked.files) byName.get(f.name)?.push(f) ?? byName.set(f.name, [f]);
  const digest = async (f: File) => sums.get(f) ?? sums.set(f, await hash(f)).get(f)!;
  const out: Found[] = [],
    lost: string[] = [];
  try {
    for (const [i, row] of rows.entries()) {
      // Bytes copied or still readable in this tab go on as they are.
      if (row.file) {
        out[i] = { file: row.file, ref: row.ref };
        continue;
      }
      for (const f of new Set([byPath.get(row.ref?.path ?? ''), ...(byName.get(photoName(row)) ?? [])]))
        if (f && (await digest(f)) === row.sha256) {
          out[i] = { file: f, ref: picked.refs.get(f) };
          break;
        }
      if (!out[i]) lost.push(photoName(row));
    }
  } finally {
    close();
  }
  if (lost.length) throw new Missing('Thư mục đã chọn thiếu ảnh hoặc có ảnh khác: ' + listed(lost) + '.', rows);
  return out;
}

// SPEC 117 FR-1173: a photo changed on disk after it was read no longer reads; name it.
export async function changedDuring(photos: Photo[]) {
  const lost: string[] = [],
    rows: Saved[] = [];
  for (const p of photos) {
    const gone = await p.file.slice(0, 1).arrayBuffer().then(() => false, () => true);
    if (gone) lost.push(photoName(p));
    // Photos still readable keep their bytes, so match() looks up only the ones that changed.
    rows.push(gone ? bare(p) : p);
  }
  if (lost.length)
    return new Missing('Ảnh đã thay đổi trong lúc chạy: ' + listed(lost) + '. Chọn lại thư mục ảnh để chạy tiếp.', rows);
}

// SPEC 117 FR-1173: a finished autosave opens from its saved parts without its originals. These
// empty files stand in for them; originals() reads them again before anything uses the bytes.
const standIns = new WeakSet<File>();
export const isStandIn = (file: File) => standIns.has(file);
export function standIn(row: Saved): Found {
  const file = new File([], photoName(row));
  standIns.add(file);
  return { file, ref: row.ref };
}
// `chosen` are the photos picked again for this call, by index.
export async function originals(photos: Photo[], chosen: Found[] = []) {
  const list = chosen.length ? photos.map((p, i) => (chosen[i] ? { ...p, ...chosen[i] } : p)) : photos;
  if (!list.some((p) => standIns.has(p.file))) return list;
  const found = await linked(list.map((p) => (standIns.has(p.file) ? bare(p) : p)));
  return list.map((p, i) => ({ ...p, ...found[i] }));
}

// SPEC 117 FR-1174: the references of a .ovfly version 3 by project id, in this browser profile only.
function links(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest) {
  return new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open('openviet-flycam-links', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('projects');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction('projects', mode),
        req = use(tx.objectStore('projects'));
      tx.oncomplete = () => (db.close(), resolve(req.result));
      tx.onabort = () => (db.close(), reject(tx.error));
    };
  });
}
export const remember = (id: string, refs: Ref[]) => links('readwrite', (s) => s.put(refs, id));
export const recall = (id: string) => links('readonly', (s) => s.get(id)) as Promise<Ref[] | undefined>;
