import { installFast } from "./mapGeometry";
import type { GisGeometry } from "./api";
import type { Work } from "./geometryPlan";
let ready: Promise<boolean> | undefined;
export function startFast() {
  return (ready ??= (async () => {
    try {
      const { instance } = await WebAssembly.instantiate(
        await (
          await fetch(new URL("./fast.wasm", import.meta.url))
        ).arrayBuffer(),
      );
      installFast(
        instance.exports as unknown as Parameters<typeof installFast>[0],
      );
      return true;
    } catch {
      return false;
    }
  })());
}
export function computePlan(
  work: Work,
  index: number,
  signal: AbortSignal,
): Promise<GisGeometry[] | undefined> {
  const { kind, rows, sketch } = work;
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw Error("Trùng đối tượng.");
  if (
    kind === "split" &&
    (!Array.isArray(sketch?.coordinates) || sketch.coordinates.length > 64)
  )
    throw Error("Đường cắt tối đa 64 đỉnh.");
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./direct.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      resolve(undefined);
      return;
    }
    const end = () => {
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      end();
      reject(new DOMException("Hủy", "AbortError"));
    };
    const timer = setTimeout(() => {
      end();
      resolve(undefined);
    }, 12000);
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = () => {
      end();
      resolve(undefined);
    };
    worker.onmessage = ({ data }) => {
      end();
      if (data.error) reject(Error(data.error));
      else resolve(data.shapes);
    };
    worker.postMessage({
      kind,
      ids: rows.map((r) => r.id),
      items: kind === "delete" ? [] : rows.map((r) => r.geometry),
      index,
      sketch,
    });
  });
}
