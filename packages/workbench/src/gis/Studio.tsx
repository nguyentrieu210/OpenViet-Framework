import { useEffect, useState, useRef } from "react";
import { zipSync } from "fflate";
const ops = {
  validate: "Kiểm tra topology",
  move: "Dịch đối tượng",
  rotate: "Xoay quanh trọng tâm",
  vertex: "Đặt tọa độ đỉnh",
  snap: "Bắt đỉnh đối tượng khác trong cùng tệp",
  split: "Tách đường tại đỉnh",
  merge: "Hợp hai vùng",
  box: "Tìm đỉnh trong khung",
  batch: "Dịch toàn tệp song song",
};
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function folder(scope?: string) {
  if (!scope || !navigator.storage?.getDirectory)
    throw Error("Cần đăng nhập và trình duyệt hỗ trợ OPFS.");
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope),
  );
  return (await navigator.storage.getDirectory()).getDirectoryHandle(
    "studio-" + Array.from(new Uint8Array(hash)).join("-"),
    { create: true },
  );
}
export function Studio({ scope }: { scope?: string }) {
  const [files, setFiles] = useState<File[]>([]),
    [names, list] = useState<string[]>([]),
    [op, action] = useState("validate"),
    [format, choose] = useState("GeoJSON"),
    [msg, note] = useState(""),
    [busy, setBusy] = useState(false);
  const [params, set] = useState({ i: 0, j: 0, m: 1, x: 0, y: 0, d: 0.001 });
  const [result, output] = useState<File>();
  const workers = useRef(new Set<Worker>());
  async function refresh() {
    const names: string[] = [];
    for await (const name of ((await folder(scope)) as any).keys())
      names.push(name);
    list(names.sort());
  }
  useEffect(() => {
    refresh().catch(() => {});
    return () => workers.current.forEach((w) => w.terminate());
  }, [scope]);
  async function task(fn: () => Promise<string>) {
    setBusy(true);
    note("Đang xử lý…");
    try {
      note(await fn());
    } catch (e) {
      note(String(e));
    } finally {
      setBusy(false);
    }
  }
  function run(data: any): Promise<any> {
    return new Promise((resolve, reject) => {
      const w = data.format
        ? new Worker("/assets/convert-281.js")
        : new Worker(new URL("./studio.worker.ts", import.meta.url), {
            type: "module",
          });
      workers.current.add(w);
      function stop() {
        clearTimeout(timer);
        w.terminate();
        workers.current.delete(w);
      }
      const timer = setTimeout(() => {
        stop();
        reject(Error("Quá thời gian xử lý."));
      }, 90000);
      w.onerror = (e) => {
        stop();
        reject(Error(e.message || "Không chạy được worker."));
      };
      w.onmessage = ({ data }) => {
        stop();
        data.error ? reject(Error(data.error)) : resolve(data);
      };
      w.postMessage(data);
    });
  }
  function select(f: File[]) {
    setFiles(f);
    output(undefined);
    note("");
  }
  async function edit() {
    output(undefined);
    if (files.length !== 1 || files[0].size > 8388608)
      throw Error("Chọn một FeatureCollection GeoJSON tối đa 8 MiB.");
    if (Object.values(params).some((v) => !Number.isFinite(v)))
      throw Error("Thiếu tham số.");
    let fc = JSON.parse(await files[0].text());
    if (fc.type !== "FeatureCollection" || !fc.features?.length)
      throw Error("Cần FeatureCollection có dữ liệu.");
    const request = { op, ...params, fc };
    let label = "";
    if (op === "batch") {
      fc = (await run({ ...request, op: "validate" })).fc;
      const points: number[][] = [];
      function collect(a: any) {
        if (typeof a[0] === "number") points.push(a);
        else a.forEach(collect);
      }
      for (const f of fc.features) collect(f.geometry.coordinates);
      const count = Math.min(
        4,
        navigator.hardwareConcurrency || 2,
        Math.ceil(points.length / 16384),
      );
      const chunkSize = Math.min(65536, Math.ceil(points.length / count));
      let simd = true;
      await Promise.all(
        Array.from({ length: count }, async (_, k) => {
          for (
            let offset = k * chunkSize;
            offset < points.length;
            offset += count * chunkSize
          ) {
            const chunk = points.slice(offset, offset + chunkSize);
            const r = await run({
              coords: Float64Array.from(chunk.flat()),
              x: params.x,
              y: params.y,
            });
            simd &&= r.simd;
            chunk.forEach((p, j) => {
              p[0] = r.coords[j * 2];
              p[1] = r.coords[j * 2 + 1];
            });
          }
        }),
      );
      label = count + " worker · " + (simd ? "SIMD" : "CPU") + " · ";
    }
    const r = await run({
      ...request,
      fc,
      op: op === "batch" ? "validate" : op,
    });
    if (r.hits)
      return (
        "Chỉ số đối tượng có đỉnh trong khung: " +
        (r.hits.join(", ") || "Không có")
      );
    output(new File([JSON.stringify(r.fc)], "ket-qua.geojson"));
    return label + r.fc.features.length + " đối tượng hợp lệ.";
  }
  async function convert() {
    if (
      files.reduce((s, f) => s + f.size, 0) > 67108864 ||
      files.some(
        (f) => !/[.](shp|dbf|shx|prj|cpg|gpkg|dxf|geojson|json)$/i.test(f.name),
      )
    )
      throw Error("Kiểm tra định dạng, tổng dung lượng tối đa 64 MiB.");
    for (const f of files) await f.slice(0, 1).arrayBuffer();
    const { result } = await run({ files, format });
    const keys = Object.keys(result);
    if (!keys.length) throw Error("Không có kết quả.");
    if (keys.length === 1) download(new Blob([result[keys[0]]]), keys[0]);
    else download(new Blob([new Uint8Array(zipSync(result))]), "output.zip");
    return "Đã tạo " + keys.join(", ");
  }
  return (
    <fieldset
      disabled={busy}
      style={{
        display: "grid",
        gap: 9,
        padding: 14,
        minWidth: 0,
        maxHeight: "55vh",
        overflow: "auto",
      }}
    >
      <legend>Không gian tệp cá nhân</legend>
      <input
        aria-label="Tệp cá nhân"
        type="file"
        multiple
        onChange={(e) => select(Array.from(e.target.files || []))}
      />
      <small style={{ overflowWrap: "anywhere" }}>
        {files.map((f) => f.name).join(", ") ||
          "Chọn tệp hoặc mở từ bộ nhớ trình duyệt."}
      </small>
      <strong>Biên tập GeoJSON 2D</strong>
      <select
        aria-label="Phép biên tập"
        value={op}
        onChange={(e) => {
          action(e.target.value);
          output(undefined);
          note("");
        }}
      >
        {Object.entries(ops).map(([id, title]) => (
          <option value={id} key={id}>
            {title}
          </option>
        ))}
      </select>
      <small>
        Chỉ số từ 0. Tọa độ phẳng theo đơn vị tệp. Hợp vùng giữ thuộc tính đối
        tượng đầu. Bản gốc không đổi.
      </small>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {(Object.keys(params) as Array<keyof typeof params>)
          .filter((k) =>
            (
              ({
                validate: "",
                batch: "xy",
                move: "ixy",
                vertex: "ijxy",
                snap: "ijxyd",
                box: "xyd",
                merge: "im",
                rotate: "ix",
                split: "ij",
              }) as Record<string, string>
            )[op].includes(k),
          )
          .map((k) => (
            <label key={k}>
              {
                {
                  i: "Đối tượng",
                  m: "Vùng thứ hai",
                  j: "Đỉnh",
                  x: op === "rotate" ? "Góc (°)" : "X",
                  y: "Y",
                  d: op === "box" ? "Nửa cạnh" : "Khoảng bắt",
                }[k]
              }{" "}
              <input
                style={{ width: 90 }}
                type="number"
                step="any"
                value={Number.isNaN(params[k]) ? "" : params[k]}
                onChange={(e) => {
                  set({ ...params, [k]: e.target.valueAsNumber });
                  output(undefined);
                }}
              />
            </label>
          ))}
      </div>
      <button type="button" disabled={!files.length} onClick={() => task(edit)}>
        Chạy biên tập
      </button>
      {result && (
        <div>
          <button type="button" onClick={() => download(result, result.name)}>
            Tải GeoJSON
          </button>
          <button type="button" onClick={() => select([result])}>
            Dùng kết quả tiếp
          </button>
        </div>
      )}
      <output aria-live="polite">{msg}</output>
      <strong>Chuyển đổi vector</strong>
      <small>
        Chọn một lớp, SHP cần kèm SHX và DBF. Giữ tọa độ nguồn. DXF có thể mất
        thuộc tính và hệ tọa độ.{" "}
        <a href="/assets/gdal3-281.txt" target="_blank" rel="noreferrer">
          GDAL3.js 2.8.1 · LGPL
        </a>{" "}
        ·{" "}
        <a
          href="https://github.com/bugra9/gdal3.js"
          target="_blank"
          rel="noreferrer"
        >
          Mã nguồn
        </a>
      </small>
      <select
        aria-label="Định dạng đích"
        value={format}
        onChange={(e) => choose(e.target.value)}
      >
        {["GeoJSON", "GPKG", "ESRI Shapefile", "DXF"].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
      <button
        type="button"
        disabled={!files.length}
        onClick={() => task(convert)}
      >
        Chuyển và tải tệp
      </button>
      <strong>Bộ nhớ trình duyệt · OPFS</strong>
      <small>
        Tệp còn trên thiết bị sau đăng xuất. Xóa dữ liệu trang có thể làm mất
        tệp. Giữ bản sao riêng.
      </small>
      <button
        type="button"
        disabled={!files.length || !scope}
        onClick={() =>
          task(async () => {
            const dir = await folder(scope);
            for (const f of files) {
              const name = crypto.randomUUID() + "-" + f.name;
              const handle = await dir.getFileHandle(name, { create: true });
              try {
                await f.stream().pipeTo(await handle.createWritable());
              } catch (e) {
                await dir.removeEntry(name);
                throw e;
              }
            }
            await refresh();
            return "Đã lưu trên máy.";
          })
        }
      >
        Lưu tệp trên máy
      </button>
      {names.map((n) => (
        <div key={n} style={{ overflowWrap: "anywhere" }}>
          {n.slice(37)}{" "}
          <button
            type="button"
            onClick={() =>
              task(async () => {
                const f = await (
                  await (await folder(scope)).getFileHandle(n)
                ).getFile();
                select([new File([f], n.slice(37))]);
                return "Đã mở tệp.";
              })
            }
          >
            Mở tệp
          </button>
          <button
            type="button"
            onClick={() =>
              task(async () => {
                const f = await (
                  await (await folder(scope)).getFileHandle(n)
                ).getFile();
                download(f, n.slice(37));
                return "Đã tải.";
              })
            }
          >
            Tải bản sao
          </button>
          <button
            type="button"
            onClick={() =>
              task(async () => {
                if (!confirm("Xóa " + n.slice(37) + " khỏi máy?"))
                  return "Đã hủy.";
                await (await folder(scope)).removeEntry(n);
                select([]);
                await refresh();
                return "Đã xóa.";
              })
            }
          >
            Xóa tệp
          </button>
        </div>
      ))}
    </fieldset>
  );
}
