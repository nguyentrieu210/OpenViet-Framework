import { AwsClient } from 'aws4fetch';
import { Zip, ZipPassThrough } from 'fflate';
import proj4 from 'proj4';
import { bytesToHex } from '@noble/hashes/utils';
import viewer from '../../../../tools/flycam/viewer.html?raw';
import type { Destination } from './desktop';
import type { Result } from './results';

export type Upload = {
  archive?: boolean | 'tiles' | 'both';
  settings: Destination;
  grid: NonNullable<Result['grid']>;
  epsg: number;
  image: File;
  digest: string;
};
const half = 20037508.342789244;
const publisher = 'openviet-flycam';
const sha = async (data: Blob) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', await data.arrayBuffer())));
function https(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw Error('Chỉ dùng URL HTTPS không có khóa và tham số.');
  return url;
}
function storage(s: Destination) {
  if (
    !s.access ||
    !s.secret ||
    !/^([a-z0-9-]+)$/.test(s.region) ||
    !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(s.bucket) ||
    s.bucket.includes('..')
  )
    throw Error('Kiểm tra khóa, vùng và bucket S3.');
  const endpoint = https(s.endpoint || 'https://s3.' + s.region + '.amazonaws.com');
  if (!/^\/[a-zA-Z0-9/_-]*$/.test(endpoint.pathname)) throw Error('Đường dẫn endpoint không hợp lệ.');
  if (!s.pathStyle) {
    if (/^[0-9.]+$/.test(endpoint.hostname) || endpoint.hostname.includes(':'))
      throw Error('Chọn địa chỉ dạng đường dẫn khi dùng IP.');
    endpoint.hostname = s.bucket + '.' + endpoint.hostname;
  }
  const base = endpoint.href.replace(/\/+$/, '') + (s.pathStyle ? '/' + s.bucket : '');
  const client = new AwsClient({
    accessKeyId: s.access,
    secretAccessKey: s.secret,
    sessionToken: s.token || undefined,
    service: 's3',
    region: s.region,
    retries: 0,
  });
  async function request(key: string, body?: Blob, headers: Record<string, string> = {}) {
    const method = body ? 'PUT' : 'HEAD';
    if (!body) headers['x-amz-content-sha256'] = await sha(new Blob());
    const req = await client.sign(base + '/' + key, {
      method,
      body,
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    let res: Response;
    try {
      res = await fetch(req, { signal: AbortSignal.timeout(60000) });
    } catch {
      throw Error('Không kết nối được S3. Kiểm tra HTTPS, mạng và CORS cho HEAD, PUT và các tiêu đề x-amz.');
    }
    if (res.status === 404 && !body) return null;
    if (res.status === 409 || res.status === 412)
      throw Error('Bản đồ trên kho vừa thay đổi. Đã dừng để tránh ghi đè.');
    if (res.status === 401 || res.status === 403)
      throw Error('S3 từ chối truy cập. Kiểm tra khóa, vùng và quyền đọc, ghi, liệt kê tiền tố.');
    if (!res.ok)
      throw Error('Lỗi S3 ' + method + ' (HTTP ' + res.status + '). Kiểm tra endpoint và quyền trên bucket.');
    return res.headers;
  }
  function matches(h: Headers | null, digest: string, bytes: number) {
    return (
      h?.get('x-amz-meta-publisher') === publisher &&
      h.get('x-amz-meta-sha256') === digest &&
      Number(h.get('content-length')) === bytes
    );
  }
  async function put(key: string, body: Blob, previous?: Headers | null) {
    const live = previous !== undefined;
    const old = live ? previous : await request(key);
    const hash = await sha(body);
    if (matches(old, hash, body.size)) return false;
    if (old && !live) throw Error('Ô bản đồ trên kho khác nội dung. Chọn thư mục khác.');
    if (old && !old.get('etag')) throw Error('CORS của kho cần cho phép đọc ETag.');
    await request(key, body, {
      'x-amz-meta-sha256': hash,
      'x-amz-meta-publisher': publisher,
      'content-type': body.type,
      'x-amz-content-sha256': hash,
      'cache-control': live ? 'no-cache' : 'public,max-age=31536000,immutable',
      ...(old ? { 'if-match': old.get('etag')! } : { 'if-none-match': '*' }),
    });
    if (!matches(await request(key), hash, body.size))
      throw Error(
        'Không xác minh được tệp trên S3. Kiểm tra CORS cho x-amz-meta-sha256 và x-amz-meta-publisher.',
      );
    return true;
  }
  return { head: (key: string) => request(key), put };
}

function zipStorage() {
  const parts: BlobPart[] = [];
  let bytes = 0;
  const zip = new Zip((err, chunk) => {
    if (err) throw err;
    bytes += chunk.length;
    if (bytes >= 0xffffffff) throw Error('ZIP vượt 4 GB. Giảm mức zoom hoặc chia vùng xuất.');
    parts.push(chunk.slice().buffer);
  });
  return {
    async put(key: string, body: Blob) {
      const entry = new ZipPassThrough(key);
      zip.add(entry);
      entry.push(new Uint8Array(await body.arrayBuffer()), true);
      return true;
    },
    finish() {
      zip.end();
      return new Blob(parts, { type: 'application/zip' });
    },
  };
}

async function publish({ archive, settings: s, image, digest, epsg, grid: g }: Upload) {
  const prefix = s.prefix.replace(/^\/+|\/+$/g, '');
  if (!prefix.split('/').every((p) => /^[A-Za-z0-9_-]+$/.test(p)))
    throw Error('Chọn thư mục riêng, chỉ dùng chữ không dấu, số, gạch dưới hoặc gạch ngang.');
  const web = archive ? '' : https(s.web).href.replace(/\/+$/, '');
  const { minZoom: minzoom, maxZoom: maxzoom, quality } = s;
  if (
    ![minzoom, maxzoom, quality].every(Number.isInteger) ||
    minzoom < 0 ||
    maxzoom > 24 ||
    minzoom > maxzoom ||
    quality < 1 ||
    quality > 100
  )
    throw Error('Chọn mức zoom 0–24 và chất lượng WebP 1–100.');
  if (
    !Number.isInteger(epsg) ||
    ![326, 327].includes(Math.floor(epsg / 100)) ||
    epsg % 100 < 1 ||
    epsg % 100 > 60 ||
    !(g.gsd > 0) ||
    (await sha(image)) !== digest
  )
    throw Error('Bình đồ sai hệ tọa độ hoặc nội dung đã thay đổi.');
  const tiles: Blob[] = [];
  let bytes = 0;
  const zip = archive === true || archive === 'both' ? zipStorage() : undefined;
  const remote = archive ? undefined : storage(s);
  const store = zip ?? remote!;
  const root = archive ? '' : prefix + '/';
  const key = root + 'index.html';
  const previous = await remote?.head(key);
  if (previous && previous.get('x-amz-meta-publisher') !== publisher)
    throw Error('Đã có trang khác hoặc thiếu thông tin chủ bản đồ. Kiểm tra CORS hoặc chọn thư mục riêng.');
  const version = await sha(
    new Blob([JSON.stringify(['web-1', digest, g, epsg, minzoom, maxzoom, quality])]),
  );
  const folder = archive ? '' : 'maps/' + version + '/';
  const utm = '+proj=utm +zone=' + (epsg % 100) + (epsg >= 32700 ? ' +south' : '') + ' +datum=WGS84 +units=m';
  const convert = proj4(utm, 'EPSG:3857');
  let l = Infinity,
    r = -Infinity,
    b = Infinity,
    t = -Infinity;
  for (let i = 0; i <= 32; i++)
    for (const [u, v] of [
      [0, i / 32],
      [1, i / 32],
      [i / 32, 0],
      [i / 32, 1],
    ]) {
      const [x, y] = convert.forward([g.left + u * g.width * g.gsd, g.top - v * g.height * g.gsd]);
      l = Math.min(l, x);
      r = Math.max(r, x);
      b = Math.min(b, y);
      t = Math.max(t, y);
    }
  if (!(l >= -half && r <= half && b >= -half && t <= half && l < r && b < t))
    throw Error('Vùng ảnh ngoài phạm vi Web Mercator.');
  const ranges: Record<string, number[]> = {};
  let total = 0;
  for (let z = minzoom; z <= maxzoom; z++) {
    const span = (2 * half) / 2 ** z;
    const west = Math.floor((l + half) / span),
      east = Math.ceil((r + half) / span);
    const north = Math.floor((half - t) / span),
      south = Math.ceil((half - b) / span);
    ranges[z] = [west, north, east, south];
    total += (east - west) * (south - north);
  }
  if (archive && total + 3 >= 65535) throw Error('Quá nhiều ô cho một ZIP. Giảm mức zoom cuối.');
  if (archive === 'tiles' && total > 2000) throw Error('Vùng bản đồ vượt 2.000 ô. Hãy xuất ZIP.');
  const bitmap = await createImageBitmap(image);
  if (bitmap.width !== g.width || bitmap.height !== g.height)
    throw Error('Kích thước bình đồ không khớp báo cáo.');
  const src = new OffscreenCanvas(g.width, g.height).getContext('2d', { willReadFrequently: true })!;
  src.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = src.getImageData(0, 0, g.width, g.height).data;
  src.canvas.width = 1;
  const canvas = new OffscreenCanvas(256, 256),
    ctx = canvas.getContext('2d')!,
    tile = ctx.createImageData(256, 256);
  let uploaded = 0,
    reused = 0;
  for (let z = minzoom; z <= maxzoom; z++) {
    const [west, north, east, south] = ranges[z],
      size = (2 * half) / (2 ** z * 256);
    for (let x = west; x < east; x++)
      for (let y = north; y < south; y++) {
        tile.data.fill(0);
        const left = x * 256 * size - half,
          top = half - y * 256 * size;
        for (let row = 0; row < 256; row++) {
          const my = top - (row + 0.5) * size;
          if (my < b || my > t) continue;
          for (let col = 0; col < 256; col++) {
            const mx = left + (col + 0.5) * size;
            if (mx < l || mx > r) continue;
            const [e, n] = convert.inverse([mx, my]);
            const u = (e - g.left) / g.gsd - 0.5,
              v = (g.top - n) / g.gsd - 0.5;
            const ix = Math.floor(u),
              iy = Math.floor(v);
            let alpha = 0,
              red = 0,
              green = 0,
              blue = 0;
            for (let j = iy; j <= iy + 1; j++)
              for (let i = ix; i <= ix + 1; i++) {
                if (i < 0 || j < 0 || i >= g.width || j >= g.height) continue;
                const k = 4 * (j * g.width + i);
                const weight = pixels[k + 3] * (1 - Math.abs(i - u)) * (1 - Math.abs(j - v));
                alpha += weight;
                red += weight * pixels[k];
                green += weight * pixels[k + 1];
                blue += weight * pixels[k + 2];
              }
            if (alpha > 0) {
              const k = 4 * (row * 256 + col);
              tile.data[k] = red / alpha;
              tile.data[k + 1] = green / alpha;
              tile.data[k + 2] = blue / alpha;
              tile.data[k + 3] = alpha;
            }
          }
        }
        ctx.putImageData(tile, 0, 0);
        const body = await canvas.convertToBlob({ type: 'image/webp', quality: quality / 100 });
        if (body.type !== 'image/webp') throw Error('Trình duyệt không hỗ trợ mã hóa WebP.');
        if (archive === 'tiles' || archive === 'both') {
          bytes += body.size;
          if (archive === 'tiles' && bytes > 32 * 1024 * 1024 - 32772)
            throw Error('Bản đồ vượt 32 MiB. Hãy tải ZIP để giữ đầy đủ ảnh.');
          if (archive === 'both') await zip!.put(z + '/' + x + '/' + y + '.webp', body);
          if (total <= 2000 && bytes <= 32 * 1024 * 1024 - 32772) tiles.push(body);
          uploaded++;
        } else if (await store.put(root + folder + z + '/' + x + '/' + y + '.webp', body)) uploaded++;
        else reused++;
        self.postMessage({
          progress: {
            label:
              (archive === 'tiles' ? 'Tạo lớp bản đồ · ' : archive ? 'ZIP WebP · ' : 'WebP lên S3 · ') +
              (uploaded + reused) +
              '/' +
              total,
            percent: (98 * (uploaded + reused)) / total,
          },
        });
      }
  }
  const bounds = [...proj4('EPSG:3857', 'EPSG:4326', [l, b]), ...proj4('EPSG:3857', 'EPSG:4326', [r, t])];
  const metadata = {
    bounds,
    ranges,
    minzoom,
    maxzoom,
    format: 'webp',
    scheme: 'xyz',
    center: [((l + r) / 2 + half) / (2 * half), (half - (b + t) / 2) / (2 * half)],
    tiles: ['{z}/{x}/{y}.webp'],
  };
  if (archive === 'tiles')
    return { pack: { center: metadata.center, ranges, bounds, tiles }, uploaded, reused, url: '' };
  await store.put(
    root + folder + 'map.json',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' }),
  );
  metadata.tiles = [folder + metadata.tiles[0]];
  await store.put(
    key,
    new Blob([viewer.replace('/*CONFIG*/', JSON.stringify(metadata))], { type: 'text/html; charset=utf-8' }),
    previous,
  );
  if (zip) {
    await zip.put(
      'README.txt',
      new Blob([
        'Giải nén rồi mở index.html trong trình duyệt.\r\nĐưa lên web: chép toàn bộ nội dung đã giải nén vào một thư mục riêng trên máy chủ tĩnh, giữ nguyên đường dẫn. Mở URL thư mục đó kèm /index.html.\r\nXYZ: {z}/{x}/{y}.webp (EPSG:3857). Thông tin phạm vi và zoom nằm trong map.json.',
      ]),
    );
    return {
      blob: zip.finish(),
      pack:
        archive === 'both' && tiles.length === total
          ? { center: metadata.center, ranges, bounds, tiles }
          : undefined,
      uploaded,
      reused,
      url: '',
    };
  }
  return { url: web + '/' + key, uploaded, reused };
}
self.onmessage = async ({ data }: MessageEvent<Upload>) => {
  try {
    self.postMessage({ result: await publish(data) });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error && error.constructor === Error
          ? error.message
          : data.archive
            ? 'Không thể tạo ZIP. Kiểm tra dung lượng bộ nhớ và hỗ trợ WebP.'
            : 'Không thể xuất bản. Kiểm tra URL, CORS và cấu hình S3.',
    });
  }
};
