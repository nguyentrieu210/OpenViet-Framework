// gdal3.js 2.8.1, LGPL-2.1-or-later. Load only when converting a local file.
importScripts("/assets/gdal3-281.js");
self.onmessage = async ({ data: { files, format } }) => {
  try {
    const g = await initGdalJs({
      useWorker: false,
      paths: { wasm: "/assets/gdal3-281.wasm", data: "/assets/gdal3-281.data" },
    });
    const { datasets } = await g.open(files);
    const sources = datasets.filter((d) => d.type === "vector");
    if (sources.length !== 1 || sources[0].info?.layers?.length > 1)
      throw Error("Chọn một lớp vector duy nhất.");
    const options = ["-f", format];
    const path = await g.ogr2ogr(sources[0], options, "output");
    const result = {};
    for (const f of path.all?.length ? path.all : [path])
      result[f.local.split("/").pop()] = await g.getFileBytes(f);
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: String(e?.message || e) });
  }
};
