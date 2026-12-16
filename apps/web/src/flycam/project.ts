import { hash, inspectPhoto, photoName, type Photo } from './photos';
import { checkMarkers, type Marker, type Reference } from './survey';
import { native } from './desktop';

export type Profile = {
  mode: 'low' | 'balanced' | 'high' | 'custom';
  threads: number;
  ram: number;
  side: number;
  tile: number;
  pairs: 'sequence' | 'all';
  stage: 'align' | 'full';
  outputs: string[];
};
export type Params = { name: string; ref: Reference; marks: Marker[]; profile: Profile };
export const defaults: Params = {
  name: 'Chuyến bay mới',
  ref: { mode: 'relative', epsg: 32648, height: '', focal: 0 },
  marks: [],
  profile: {
    mode: 'balanced',
    threads: 4,
    ram: 4,
    side: 1800,
    tile: 768,
    pairs: 'sequence',
    stage: 'full',
    outputs: ['cloud', 'ortho', 'dsm', 'dtm', 'mesh'],
  },
};
export type Snapshot = { id: string; source: string };
type Directory = {
  getDirectoryHandle: (name: string, o: { create: boolean }) => Promise<Directory>;
  getFileHandle: (
    name: string,
    o: { create: boolean },
  ) => Promise<{ createWritable: () => Promise<FileSystemWritableFileStream> }>;
};
async function write(dir: Directory, key: string, body: Blob | string) {
  const w = await (await dir.getFileHandle(key, { create: true })).createWritable();
  try {
    await w.write(body);
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    throw e;
  }
}
export async function saveProject(
  params: Params,
  photos: Photo[],
  step: (n: number) => void,
): Promise<Snapshot | undefined> {
  const id = crypto.randomUUID();
  checkMarkers(params.marks, photos.length);
  if (!params.name.trim()) throw Error('Điền tên dự án.');
  const json = JSON.stringify({
    ...params,
    id,
    version: 1,
    photos: photos.map((p) => ({ sha256: p.sha256, name: photoName(p), position: p.position })),
  });
  let root: Directory | undefined, dir: Directory | undefined;
  if (native) {
    if (!(await native.begin(id))) return;
  } else {
    const picker = (window as unknown as { showDirectoryPicker?: (opts: object) => Promise<Directory> })
      .showDirectoryPicker;
    if (!picker) throw Error('Mở bằng Chrome, Edge hoặc bản Windows để lưu thư mục dự án.');
    root = await (await picker({ mode: 'readwrite' })).getDirectoryHandle(id + '.ovfly', { create: true });
    dir = await root.getDirectoryHandle('images', { create: true });
  }
  for (const [i, photo] of photos.entries()) {
    step(i);
    if (native) await native.image(i, photo.file);
    else await write(dir!, i + '.jpg', photo.file);
  }
  if (native) await native.finish(json);
  else await write(root!, 'project.json', json);
  return { id, source: await hash(new Blob([json])) };
}
export function filesByName(files: File[]) {
  return new Map(files.map((f) => [f.webkitRelativePath.split('/').slice(1).join('/') || f.name, f]));
}
export async function openProject(files: File[], step: (n: number) => void) {
  const tree = filesByName(files);
  const manifest = tree.get('project.json');
  if (!manifest) throw Error('Chọn đúng thư mục .ovfly có project.json.');
  const p = JSON.parse(await manifest.text());
  if (
    p.version !== 1 ||
    typeof p.name !== 'string' ||
    !/^([a-f0-9-]{36})$/.test(p.id) ||
    !Array.isArray(p.photos) ||
    !p.photos.length ||
    !['low', 'balanced', 'high', 'custom'].includes(p.profile?.mode) ||
    !Array.isArray(p.profile.outputs) ||
    !['relative', 'gps', 'gcp'].includes(p.ref?.mode) ||
    typeof p.ref.height !== 'string' ||
    !Array.isArray(p.marks)
  )
    throw Error('Dự án không hợp lệ hoặc sai phiên bản.');
  checkMarkers(p.marks, p.photos.length);
  const photos: Photo[] = [],
    seen = new Map<string, number>();
  for (const [i, item] of p.photos.entries()) {
    step(i);
    const file = tree.get('images/' + i + '.jpg');
    if (!file || typeof item.name !== 'string') throw Error('Thiếu ảnh số ' + (i + 1));
    const photo = await inspectPhoto(file, seen, i);
    if (photo.sha256 !== item.sha256) throw Error('Ảnh số ' + (i + 1) + ' đã thay đổi.');
    photos.push({ ...photo, name: item.name });
  }
  const source = await hash(manifest);
  await native?.activate(manifest);
  return {
    photos,
    snapshot: { id: p.id, source },
    params: {
      name: p.name,
      ref: p.ref,
      marks: p.marks,
      profile: { ...defaults.profile, ...p.profile },
    } as Params,
  };
}
