import { original, changedParts, type Quality } from './quality';
import type { Photo, Ref, Saved } from './photos';
import { bare } from './handles';
import type { Params, Snapshot } from './project';
export type Phase = 'align' | 'dense' | 'auto' | 'dem' | 'ortho';
export type Source = { photos: Photo[]; params: Params; snapshot?: Snapshot };
export type Job = {
  quality?: Quality;
  snapshot?: Snapshot;
  id: string;
  owner: string;
  name: string;
  count: number;
  date: number;
  label: string;
  phase: Phase;
  complete: boolean;
  durable: boolean;
  sizes: Record<string, number>;
  revision: string;
  // SPEC 117 FR-1172: no photo bytes in the autosave. Absent in autosaves from before.
  linked?: boolean;
  // Some photos have neither bytes nor a reference: Chạy tiếp asks for them again.
  lost?: boolean;
};
export type Key = Pick<Job, 'id' | 'owner' | 'revision'>;
const name = 'openviet-flycam-resume-v1';
const conflict = 'Bản tự lưu đã thay đổi ở tab khác. Mở lại danh sách để cập nhật.';
let connection: Promise<IDBDatabase> | undefined;

export function storageError(e: unknown) {
  if (e instanceof DOMException && e.name === 'QuotaExceededError')
    return Error(
      'Không đủ chỗ tự lưu. Giải phóng dung lượng rồi chạy tiếp hoặc tắt Tự lưu để chạy trong phiên.',
    );
  return e instanceof DOMException
    ? Error('Không đọc hoặc ghi được bản tự lưu. Kiểm tra dung lượng và quyền lưu dữ liệu trang web.')
    : e;
}
function database() {
  if (!globalThis.indexedDB) throw Error('Trình duyệt chặn lưu dữ liệu. Tắt Tự lưu để chạy trong phiên.');
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('jobs', { keyPath: 'id' }).createIndex('owner', 'owner');
      open.result.createObjectStore('parts');
    };
    open.onerror = () => {
      connection = undefined;
      reject(storageError(open.error));
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = db.onclose = () => {
        connection = undefined;
        db.close();
      };
      resolve(db);
    };
  }));
}
export async function listJobs(owner: string): Promise<Job[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction('jobs').objectStore('jobs').index('owner').getAll(owner);
    req.onsuccess = () => resolve(req.result.sort((a: Job, b: Job) => b.date - a.date));
    req.onerror = () => reject(storageError(req.error));
  });
}
export async function exclusive<T>(id: string, task: () => Promise<T>) {
  if (!navigator.locks) throw Error('Cần trình duyệt hỗ trợ khóa dữ liệu. Tắt Tự lưu để chạy trong phiên.');
  return navigator.locks.request(name + ':' + id, { ifAvailable: true }, async (lock) => {
    if (!lock) throw Error('Dự án đang chạy ở tab khác.');
    return task();
  });
}
// Both the worker and the foreground view commit the part and its visible
// progress in a single strict transaction. An old worker cannot resurrect a job.
async function update(
  key: Key,
  edit: (parts: IDBObjectStore, job: Job) => void,
  create?: Job,
  remove = false,
  durability: IDBTransactionDurability = 'strict',
) {
  const db = await database();
  return new Promise<Job>((resolve, reject) => {
    const tx = db.transaction(['jobs', 'parts'], 'readwrite', { durability });
    const jobs = tx.objectStore('jobs'),
      parts = tx.objectStore('parts');
    let next: Job, failure: unknown;
    tx.oncomplete = () => resolve(next);
    tx.onabort = () => reject(storageError(failure ?? tx.error ?? Error('Giao dịch tự lưu bị ngắt.')));
    const read = jobs.get(key.id);
    read.onsuccess = () => {
      try {
        const found = read.result as Job | undefined;
        if (create ? found : !found || found.owner !== key.owner || found.revision !== key.revision)
          throw Error(conflict);
        next = create ?? found!;
        edit(parts, next);
        next.date = Date.now();
        if (remove) jobs.delete(key.id);
        else jobs.put(next);
      } catch (e) {
        failure = e;
        tx.abort();
      }
    };
  });
}
function bytes(value: unknown): number {
  if (value instanceof Blob) return value.size;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value.byteLength;
  if (value instanceof Map) return bytes([...value.values()]);
  if (value && typeof value === 'object')
    return Object.values(value).reduce((sum: number, v) => sum + bytes(v), 0);
  return typeof value === 'string' ? value.length * 2 : 8;
}
export function size(job: Job) {
  return Object.values(job.sizes).reduce((sum, n) => sum + n, 0);
}
// Private scratch area. Never remove the shared WebSfM directory.
export function stageRoot(key: Key) {
  return 'flycam-stage-' + key.id;
}
export async function clearStages(key: Key) {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(stageRoot(key), { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError'))
      console.warn('Không dọn được dữ liệu tạm Flycam', error);
  }
}
export function erase(job: Job) {
  return exclusive(job.id, async () => {
    const deleted = await update(job, parts => parts.delete(IDBKeyRange.bound([job.id], [job.id, []])), undefined, true);
    await clearStages(job);
    return deleted;
  });
}
const lost = (photos: Saved[]) => photos.some((p) => !p.file && !p.ref?.root);
export async function begin(owner: string, phase: Phase, source: Source, id: string, old?: Job, copy = false) {
  // SPEC 117 FR-1172: photo bytes are copied only for photos without a reference, and only when asked.
  const photos = source.photos.map((p) => (copy && !p.ref?.root ? p : bare(p)));
  const input = { ...source, photos, linked: photos.every((p) => !p.file) };
  let durable = false;
  if (!old) {
    const quota = await navigator.storage?.estimate?.().catch(() => undefined);
    if (quota?.quota && quota.quota - (quota.usage ?? 0) < bytes(input))
      throw storageError(new DOMException('', 'QuotaExceededError'));
    durable = (await navigator.storage?.persist?.().catch(() => false)) ?? false;
  }
  const base: Job = old ?? {
    owner,
    id,
    phase,
    durable,
    complete: false,
    revision: crypto.randomUUID(),
    label: 'Đã lưu ảnh',
    date: Date.now(),
    sizes: {},
    name: source.params.name,
    count: source.photos.length,
    linked: input.linked,
    lost: lost(photos),
  };
  if (owner !== base.owner) throw Error(conflict);
  return update(
    base,
    (parts, job) => {
      if (!old) {
        parts.add(input, [id, 'input']);
        job.sizes.input = bytes(input);
      }
      const quality = source.params.profile.quality ?? original;
      const stale = old ? changedParts(job.quality ?? original, quality) : [];
      for (const prefix of stale) {
        parts.delete(IDBKeyRange.bound([id, prefix], [id, prefix + '\uffff']));
        for (const k of Object.keys(job.sizes)) if (k.startsWith(prefix)) delete job.sizes[k];
      }
      job.quality = quality;
      job.snapshot = source.snapshot;
      job.revision = crypto.randomUUID();
      job.phase = phase;
      job.complete = false;
      if (stale.length) job.label = 'Đã lưu thiết lập mới';
      else if (old?.complete) job.label = 'Đã lưu kết quả trước';
    },
    old ? undefined : base,
  );
}
export async function readPart<T>(key: Key | undefined, part: string): Promise<T | undefined> {
  if (!key) return;
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction('parts').objectStore('parts').get([key.id, part]);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storageError(req.error));
  });
}
export async function readParts<T>(key: Key | undefined, prefix: string): Promise<T[]> {
  if (!key) return [];
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db
      .transaction('parts')
      .objectStore('parts')
      .getAll(IDBKeyRange.bound([key.id, prefix], [key.id, prefix + '￿']));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(storageError(req.error));
  });
}
export async function reopen(job: Job, owner: string) {
  if (job.owner !== owner) throw Error(conflict);
  const live = (await listJobs(owner)).find((x) => x.id === job.id);
  if (!live || live.revision !== job.revision) throw Error(conflict);
  const data = await readPart<Omit<Source, 'photos'> & { photos: Saved[] }>(job, 'input');
  // SPEC 117 FR-1173: linked photos are read again by handles.ts linked().
  if (!data || data.photos.length !== job.count || data.photos.some((p) => !(p.file instanceof File) && !p.ref))
    throw Error('Bản tự lưu thiếu ảnh. Chọn lại bộ ảnh gốc.');
  if (live.quality) {
    data.params.profile.quality = live.quality;
    data.snapshot = live.snapshot;
  }
  return data;
}
// SPEC 117 FR-1173: the references of photos picked again replace the saved ones.
export async function relink(job: Job, found: { ref?: Ref }[]) {
  const data = await readPart<{ photos: Saved[] }>(job, 'input');
  if (!data || !found.some((f) => f.ref?.root)) return;
  data.photos.forEach((p, i) => {
    if (!p.file && found[i]?.ref?.root) p.ref = found[i].ref;
  });
  await update(job, (parts, next) => {
    parts.put(data, [job.id, 'input']);
    next.sizes.input = bytes(data);
    next.lost = lost(data.photos);
  });
}
export async function writePart(
  key: Key | undefined,
  part: string,
  value: unknown,
  label: string,
  discard: string[] = [],
  complete = false,
  // SPEC 116 FR-1166: relaxed for parts that can be computed again.
  durability: IDBTransactionDurability = 'strict',
) {
  if (!key) return;
  const amount = bytes(value);
  await update(
    key,
    (parts, job) => {
      for (const prefix of discard) {
        parts.delete(IDBKeyRange.bound([key.id, prefix], [key.id, prefix + '\uffff']));
        for (const k of Object.keys(job.sizes)) if (k.startsWith(prefix)) delete job.sizes[k];
      }
      parts.put(value, [key.id, part]);
      // Matching an exhaustive flight can produce many thousands of rows.
      // Keep a running size for write-once rows, not a growing manifest.
      const row = /^(cpu|match|ortho):/.exec(part)?.[0];
      if (row) job.sizes[row] = (job.sizes[row] ?? 0) + amount;
      else job.sizes[part] = amount;
      job.label = label;
      job.complete = complete;
    },
    undefined,
    false,
    durability,
  );
}
