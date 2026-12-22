import { standard, validQuality, type Quality } from './quality';
import { hash, inspectPhotos, photoName, type Photo, type Saved } from './photos';
import { checkMarkers, validReference, type Marker, type Reference } from './survey';
import { native } from './desktop';
import { linked, recall, remember, type Found } from './handles';

export type Profile = {
  websfm?: boolean;
  survey?: { auto?: boolean; rows?: boolean; strict?: boolean; ai?: 'off'|'sift'|'disk'|'aliked'; cm?: number; seam?: 'graphcut'|'nadir'; balance?: boolean };
  quality?: Quality;
  selfCalibrate?: boolean;
  lens?: { k1: number; k2: number; p1: number; p2: number; skew: number };
  gpsSigma?: number;
  gcpSigma?: number;
  accelerator?: 'auto' | 'cpu' | 'cuda' | 'opencl' | 'hybrid';
  mode: 'low' | 'balanced' | 'high' | 'custom';
  threads: number;
  ram: number;
  side: number;
  tile: number;
  pairs: 'sequence' | 'all';
  stage: 'align' | 'full';
  outputs: string[];
  /** SPEC 117 FR-1176: run once after photos are added. Absent: do nothing. */
  after?: 'align' | 'auto';
};
export const presets = { low: [960, 2, 2, 480], balanced: [1800, 4, 4, 768], high: [3200, 8, 8, 1024] };
// SPEC 123: deviceMemory is a coarse hint, not available memory. Do not
// infer a large machine when either hint is absent. Keep alignment independent.
type Device = { hardwareConcurrency?: number; deviceMemory?: number };
export function webDefaults(device: Device = globalThis.navigator ?? {}) {
  const cpu = Math.max(1, Math.floor(device.hardwareConcurrency || 4));
  const memory = device.deviceMemory || 4;
  const weak = cpu <= 2 || memory <= 4;
  const workstation = cpu >= 12 && memory >= 8;
  // A browser reporting 8 GiB may be masking a larger machine. Keep allocations conservative.
  const ram = weak ? 2 : workstation ? Math.min(128, Math.floor(memory * 0.625)) : memory >= 16 && cpu >= 8 ? 8 : 4;
  const threads = workstation ? Math.min(cpu - Math.ceil(cpu / 8), ram * 4) : Math.min(cpu, ram);
  const mode = weak ? 'low' : workstation ? 'high' : 'balanced';
  const quality: Quality = { dense: memory <= 2 || cpu === 1 ? 640 : weak ? 1800 : 3200, dem: 1, ortho: 1 };
  return {
    workstation,
    mode: mode as 'low' | 'balanced' | 'high',
    threads,
    ram,
    side: presets[mode][0],
    tile: presets[mode][3],
    quality,
  };
}
export function machine(profile: Profile, device: Device = globalThis.navigator ?? {}) {
  const auto = webDefaults(device);
  if (profile.mode !== 'custom') return { threads: auto.threads, ram: auto.ram };
  const ram = Math.min(128, Math.max(1, Math.floor(profile.ram)));
  return { threads: Math.max(1, Math.min(Math.floor(profile.threads), device.hardwareConcurrency || 4, ram * 4)), ram };
}
export type Params = { name: string; ref: Reference; marks: Marker[]; profile: Profile };
export const defaults: Params = {
  name: 'Chuyến bay mới',
  ref: { mode: 'relative', epsg: 32648, height: '', focal: 0 },
  marks: [],
  profile: {
    ...(native ? { mode: 'balanced' as const, side: 1800, threads: 4, ram: 4, tile: 768 } : webDefaults()),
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
  copy = false,
): Promise<Snapshot | undefined> {
  const id = crypto.randomUUID();
  checkMarkers(params.marks, photos.length);
  if (!params.name.trim()) throw Error('Điền tên dự án.');
  // SPEC 117 FR-1174: photos picked through the browser stay where they are (version 3).
  const link = !native && !copy && photos.every((p) => p.ref?.root);
  const json = JSON.stringify({
    ...params,
    id,
    version: native ? 2 : link ? 3 : 1,
    photos: photos.map((p) => ({
      sha256: p.sha256,
      name: photoName(p),
      position: p.position,
      ...(link ? { path: p.ref!.path, size: p.file.size } : {}),
      ...(native || link ? { camera: p.camera, captured: p.captured, error: p.error, unreadable: p.unreadable } : {}),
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
    dir = await root.getDirectoryHandle(link ? 'thumbs' : 'images', { create: true });
  }
  for (const [i, photo] of photos.entries()) {
    step(i);
    // SPEC 116 FR-1169: the thumbnail goes into the .ovfly, a worker cannot read a linked original.
    if (native)
      await native.image(
        i,
        photo.file,
        photo.link?.index,
        photo.thumb && new Uint8Array(await photo.thumb.arrayBuffer()),
      );
    else if (!link) await write(dir!, i + '.jpg', photo.file);
    else if (photo.thumb) await write(dir!, i + '.jpg', photo.thumb);
  }
  if (native) await native.finish(json);
  else await write(root!, 'project.json', json);
  // Without it, opening the project again asks for the photo folder.
  if (link)
    await remember(
      id,
      photos.map((p) => p.ref!),
    ).catch(() => {});
  return { id, source: await hash(new Blob([json])) };
}
export function filesByName(files: File[]) {
  return new Map(files.map((f) => [f.webkitRelativePath.split('/').slice(1).join('/') || f.name, f]));
}
// `spawn` starts photos.worker.ts, as for inspectPhotos. `link` reads the photos of a version 3.
export async function openProject(
  files: File[],
  step: (n: number) => void,
  spawn?: () => Worker,
  link: (rows: Saved[]) => Promise<Found[]> = (rows) => linked(rows),
) {
  const tree = filesByName(files);
  const manifest = tree.get('project.json');
  if (!manifest) throw Error('Chọn đúng thư mục .ovfly có project.json.');
  const p = JSON.parse(await manifest.text());
  if (
    ![1, 2, 3].includes(p.version) ||
    typeof p.name !== 'string' ||
    !/^([a-f0-9-]{36})$/.test(p.id) ||
    !Array.isArray(p.photos) ||
    !p.photos.length ||
    !['low', 'balanced', 'high', 'custom'].includes(p.profile?.mode) ||
    (p.profile.accelerator !== undefined &&
      !['auto', 'cpu', 'cuda', 'opencl', 'hybrid'].includes(p.profile.accelerator)) ||
    (p.profile.selfCalibrate !== undefined && typeof p.profile.selfCalibrate !== 'boolean') ||
    (p.profile.quality !== undefined && !validQuality(p.profile.quality)) ||
    (p.profile.after !== undefined && !['align', 'auto'].includes(p.profile.after)) ||
    (p.profile.websfm !== undefined && typeof p.profile.websfm !== 'boolean') ||
    (p.profile.survey !== undefined && (!p.profile.survey || typeof p.profile.survey!=='object' ||
      !['off','sift','disk','aliked'].includes(p.profile.survey.ai ?? 'off') ||
      !['graphcut','nadir'].includes(p.profile.survey.seam ?? 'graphcut') ||
      !Number.isFinite(p.profile.survey.cm ?? 0) ||
      ['auto','rows','strict','balance'].some(k=>p.profile.survey[k]!==undefined && typeof p.profile.survey[k]!=='boolean'))) ||
    !Array.isArray(p.profile.outputs) ||
    !validReference(p.ref) ||
    !Array.isArray(p.marks)
  )
    throw Error('Dự án không hợp lệ hoặc sai phiên bản.');
  checkMarkers(p.marks, p.photos.length);
  const source = await hash(manifest);
  if (p.version === 3 && native)
    throw Error('Dự án lưu trên web: mở bằng Chrome hoặc Edge, hoặc lưu lại trên web kèm Chép ảnh vào dự án.');
  if (p.version > 1) {
    if (p.version === 2 && !native) throw Error('Mở dự án liên kết bằng bản Windows để đọc ảnh gốc.');
    for (const item of p.photos) {
      if (
        typeof item.name !== 'string' ||
        (p.version === 3 && (typeof item.path !== 'string' || !Number.isSafeInteger(item.size) || item.size < 0)) ||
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
  if (links) {
    for (const [i, item] of p.photos.entries()) {
      step(i);
      const { sha256, name, camera, captured, error, position, unreadable } = item;
      const duplicateOf = seen.get(sha256);
      if (duplicateOf == null) seen.set(sha256, i);
      const { thumb, ...link } = links[i];
      photos.push({
        file: new File([], name),
        link: { ...link, index: i },
        name,
        sha256,
        camera,
        captured,
        error,
        position,
        unreadable,
        duplicateOf,
        thumb: thumb && new Blob([thumb as BlobPart], { type: 'image/jpeg' }),
      });
    }
  } else {
    // SPEC 117 FR-1174: a version 3 reads its photos where they are, through the references this
    // browser kept for the project or a folder picked again.
    const refs = p.version === 3 ? await recall(p.id).catch(() => undefined) : undefined;
    const picked =
      p.version === 3
        ? await link(
            p.photos.map((item: { name: string; sha256: string; path: string; size: number }, i: number) => ({
              name: item.name,
              sha256: item.sha256,
              ref: refs?.[i]?.path === item.path ? refs[i] : { path: item.path, size: item.size, modified: 0 },
            })),
          )
        : undefined;
    // SPEC 116 FR-1169: inspect in workers up to the first missing photo, then report the first
    // missing or changed photo in order, as one by one did.
    const images: File[] = [];
    for (const [i, item] of p.photos.entries()) {
      const file = picked ? picked[i].file : tree.get('images/' + i + '.jpg');
      if (!file || typeof item.name !== 'string') break;
      images.push(file);
    }
    step(0);
    const found = await inspectPhotos(images, seen, 0, spawn, (n) => step(Math.min(n, images.length - 1)));
    for (const [i, item] of p.photos.entries()) {
      const photo = found![i];
      if (!photo) throw Error('Thiếu ảnh số ' + (i + 1));
      if (photo.sha256 !== item.sha256) throw Error('Ảnh số ' + (i + 1) + ' đã thay đổi.');
      photos.push({ ...photo, name: item.name, ...(picked && { ref: picked[i].ref }) });
    }
    if (picked && photos.every((x) => x.ref?.root))
      await remember(
        p.id,
        photos.map((x) => x.ref!),
      ).catch(() => {});
    await native?.activate(manifest, source);
  }
  const [side, threads, ram, tile] = presets[p.profile.mode as keyof typeof presets] ?? presets.balanced;
  return {
    photos,
    snapshot: { id: p.id, source },
    params: {
      name: p.name,
      ref: p.ref,
      marks: p.marks,
      profile: { ...defaults.profile, quality: native ? undefined : standard, side, threads, ram, tile, ...p.profile },
    } as Params,
  };
}
