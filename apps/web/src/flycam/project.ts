import { standard, validQuality, type Quality } from './quality';
import { hash, inspectPhoto, photoName, type Photo } from './photos';
import { checkMarkers, validReference, type Marker, type Reference } from './survey';
import { native } from './desktop';

export type Profile = {
  quality?: Quality;
  accelerator?: 'auto' | 'cpu' | 'cuda' | 'opencl' | 'hybrid';
  mode: 'low' | 'balanced' | 'high' | 'custom';
  threads: number;
  ram: number;
  side: number;
  tile: number;
  pairs: 'sequence' | 'all';
  stage: 'align' | 'full';
  outputs: string[];
};
export const presets = { low: [960, 2, 2, 480], balanced: [1800, 4, 4, 768], high: [3200, 8, 8, 1024] };
// SPEC 116 FR-1165: presets size the browser pool to the machine, about 0.8 GB per SIFT
// worker within half the device memory (at least 4 GB). Custom keeps the user's numbers.
export function machine(profile: Profile, cap: number) {
  if (profile.mode === 'custom') return { threads: profile.threads, ram: profile.ram };
  const nav = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined;
  const ram = Math.max(4, (nav?.deviceMemory ?? 8) / 2);
  return {
    threads: Math.max(1, Math.min((nav?.hardwareConcurrency || 4) - 1, Math.floor(ram / 0.8), cap)),
    ram,
  };
}
export type Params = { name: string; ref: Reference; marks: Marker[]; profile: Profile };
export const defaults: Params = {
  name: 'Chuyến bay mới',
  ref: { mode: 'relative', epsg: 32648, height: '', focal: 0 },
  marks: [],
  profile: {
    mode: 'balanced',
    quality: native ? undefined : standard,
    threads: 4,
    ram: 4,
    side: 1800,
    tile: 768,
    accelerator: 'auto',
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
    version: native ? 2 : 1,
    photos: photos.map((p) => ({
      sha256: p.sha256,
      name: photoName(p),
      position: p.position,
      ...(native ? { camera: p.camera, captured: p.captured, error: p.error, unreadable: p.unreadable } : {}),
    })),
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
    if (native) await native.image(i, photo.file, photo.link?.index);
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
    ![1, 2].includes(p.version) ||
    typeof p.name !== 'string' ||
    !/^([a-f0-9-]{36})$/.test(p.id) ||
    !Array.isArray(p.photos) ||
    !p.photos.length ||
    !['low', 'balanced', 'high', 'custom'].includes(p.profile?.mode) ||
    (p.profile.accelerator !== undefined &&
      !['auto', 'cpu', 'cuda', 'opencl', 'hybrid'].includes(p.profile.accelerator)) ||
    (p.profile.quality !== undefined && !validQuality(p.profile.quality)) ||
    !Array.isArray(p.profile.outputs) ||
    !validReference(p.ref) ||
    !Array.isArray(p.marks)
  )
    throw Error('Dự án không hợp lệ hoặc sai phiên bản.');
  checkMarkers(p.marks, p.photos.length);
  const source = await hash(manifest);
  if (p.version === 2) {
    if (!native) throw Error('Mở dự án liên kết bằng bản Windows để đọc ảnh gốc.');
    for (const item of p.photos) {
      if (
        typeof item.name !== 'string' ||
        !/^[a-f0-9]{64}$/.test(item.sha256) ||
        [item.camera, item.error, item.captured].some((x) => x != null && typeof x !== 'string') ||
        (item.position &&
          (!Number.isFinite(item.position.longitude) ||
            !Number.isFinite(item.position.latitude) ||
            (item.position.altitude != null && !Number.isFinite(item.position.altitude))))
      )
        throw Error('Dữ liệu ảnh không hợp lệ.');
    }
  }
  const links = p.version === 2 ? await native!.activate(manifest, source) : undefined;
  const photos: Photo[] = [],
    seen = new Map<string, number>();
  for (const [i, item] of p.photos.entries()) {
    step(i);
    if (links) {
      const { sha256, name, camera, captured, error, position, unreadable } = item;
      const duplicateOf = seen.get(sha256);
      if (duplicateOf == null) seen.set(sha256, i);
      photos.push({
        file: new File([], name),
        link: { ...links[i], index: i },
        name,
        sha256,
        camera,
        captured,
        error,
        position,
        unreadable,
        duplicateOf,
      });
      continue;
    }
    const file = tree.get('images/' + i + '.jpg');
    if (!file || typeof item.name !== 'string') throw Error('Thiếu ảnh số ' + (i + 1));
    const photo = await inspectPhoto(file, seen, i);
    if (photo.sha256 !== item.sha256) throw Error('Ảnh số ' + (i + 1) + ' đã thay đổi.');
    photos.push({ ...photo, name: item.name });
  }
  if (!links) await native?.activate(manifest, source);
  const [side, threads, ram, tile] = presets[p.profile.mode as keyof typeof presets] ?? presets.balanced;
  return {
    photos,
    snapshot: { id: p.id, source },
    params: {
      name: p.name,
      ref: p.ref,
      marks: p.marks,
      profile: { ...defaults.profile, side, threads, ram, tile, ...p.profile },
    } as Params,
  };
}
