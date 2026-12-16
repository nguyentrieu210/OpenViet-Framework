import { capacity } from "./capacity";
export type SavedMap = { id: string; name: string };
type Bounds = [number, number, number, number];
type Block = {
  layer: number;
  points: boolean;
  bounds: Bounds;
  start: number;
  size: number;
};
const empty = (): Bounds => [Infinity, Infinity, -Infinity, -Infinity];
function extend(b: Bounds, x: number, y: number) {
  b[0] = Math.min(x, b[0]);
  b[1] = Math.min(y, b[1]);
  b[2] = Math.max(x, b[2]);
  b[3] = Math.max(y, b[3]);
}
async function key(scope: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope),
  );
  return "map-" + Array.from(new Uint8Array(hash)).join("-") + "-";
}
async function root() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(
    "local-maps-v1",
    { create: true },
  );
}
export async function archives(scope: string) {
  const prefix = await key(scope),
    folder = await root(),
    out: SavedMap[] = [];
  for await (const [id, d] of (folder as any).entries()) {
    if (!id.startsWith(prefix)) continue;
    try {
      const { name } = JSON.parse(
        await (await (await d.getFileHandle("index")).getFile()).text(),
      );
      out.push({ id, name });
    } catch {
      /* incomplete import */
    }
  }
  return out;
}
export async function removeMap(id: string) {
  await (await root()).removeEntry(id, { recursive: true });
}
async function* features(file: File) {
  if (/\.(ndjson|geojsonl)$/i.test(file.name)) {
    let tail = "";
    const reader = file
      .stream()
      .pipeThrough(new TextDecoderStream())
      .getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (tail + value).split("\n");
        tail = lines.pop()!;
        if (tail.length > 16777216) throw Error("Đối tượng vượt 16 MiB.");
        for (const line of lines) if (line.trim()) yield JSON.parse(line);
      }
      if (tail.trim()) yield JSON.parse(tail);
    } finally {
      await reader.cancel();
    }
  } else {
    if (file.size > 32 * 1024 * 1024)
      throw Error("Tệp trên 32 MiB cần dạng GeoJSONL hoặc NDJSON.");
    const fc = JSON.parse(await file.text());
    if (
      fc.type !== "FeatureCollection" ||
      !Array.isArray(fc.features) ||
      (fc.crs && !/4326|CRS84/.test(fc.crs.properties?.name || ""))
    )
      throw Error("Cần FeatureCollection WGS84.");
    yield* fc.features;
  }
}
export async function archive(
  scope: string,
  files: File[],
  signal: AbortSignal,
) {
  const id = (await key(scope)) + crypto.randomUUID(),
    d = await (await root()).getDirectoryHandle(id, { create: true });
  let sink: FileSystemWritableFileStream | undefined;
  try {
    const create = async (name: string) =>
      (await d.getFileHandle(name, { create: true })).createWritable();
    sink = await create("xy");
    const bounds = empty(),
      blocks: Block[] = [],
      layers = [];
    let offset = 0;
    const profile = capacity();
    for (const [layer, file] of files.entries()) {
      signal.throwIfAborted();
      if (!/\.(geojson|json|ndjson|geojsonl)$/i.test(file.name))
        throw Error("Chỉ chọn GeoJSON hoặc GeoJSONL WGS84.");
      await file.stream().pipeTo(await create("source" + layer), { signal });
      const buffers: number[][] = [[], []];
      let count = 0;
      async function flush(which: number) {
        const values = buffers[which];
        if (!values.length) return;
        const box = empty();
        for (let i = 0; i < values.length; i += 2)
          extend(box, values[i], values[i + 1]);
        const packed = new Float64Array(values);
        await sink!.write(packed);
        blocks.push({
          layer,
          points: !!which,
          bounds: box,
          start: offset,
          size: packed.byteLength,
        });
        offset += packed.byteLength;
        values.length = 0;
      }
      function vertex(p: number[]) {
        if (
          !Array.isArray(p) ||
          !Number.isFinite(p[0]) ||
          !Number.isFinite(p[1]) ||
          Math.abs(p[0]) > 180 ||
          Math.abs(p[1]) > 85.051129
        )
          throw Error("Tọa độ ngoài phạm vi WGS84 / Web Mercator.");
        const x = p[0],
          y = (Math.asinh(Math.tan((p[1] * Math.PI) / 180)) * 180) / Math.PI;
        extend(bounds, x, y);
        return [x, y];
      }
      function path(line: number[][]) {
        let last: number[] | undefined;
        for (const p of line) {
          const q = vertex(p);
          if (last) buffers[0].push(...last, ...q);
          last = q;
        }
      }
      function geometry(g: any) {
        if (!g) return;
        const c = g.coordinates;
        switch (g.type) {
          case "Point":
            buffers[1].push(...vertex(c));
            break;
          case "MultiPoint":
            for (const p of c) buffers[1].push(...vertex(p));
            break;
          case "LineString":
            path(c);
            break;
          case "MultiLineString":
          case "Polygon":
            c.forEach(path);
            break;
          case "MultiPolygon":
            for (const poly of c) poly.forEach(path);
            break;
          case "GeometryCollection":
            g.geometries.forEach(geometry);
            break;
          default:
            throw Error("Kiểu hình chưa hỗ trợ.");
        }
      }
      for await (const f of features(file)) {
        signal.throwIfAborted();
        if (f?.type !== "Feature") throw Error("Cần bản ghi Feature.");
        geometry(f.geometry);
        count++;
        for (const i of [0, 1])
          if (buffers[i].length >= profile.chunk) await flush(i);
      }
      await flush(0);
      await flush(1);
      layers.push({ name: file.name, count });
    }
    if (!blocks.length) throw Error("Không có hình học.");
    await sink.close();
    sink = undefined;
    const name =
      files[0].name +
      " · " +
      files.length +
      " lớp · " +
      new Date().toLocaleString("vi-VN");
    const manifest = await create("index");
    await manifest.write(JSON.stringify({ name, layers, blocks, bounds }));
    await manifest.close();
    return id;
  } catch (e) {
    await sink?.abort().catch(() => {});
    await removeMap(id).catch(() => {});
    throw e;
  }
}
