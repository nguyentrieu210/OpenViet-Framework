export {};
async function load(url: URL) {
  return (await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer()))
    .instance.exports as any;
}
let speed: ReturnType<typeof load> | undefined,
  studio: ReturnType<typeof load> | undefined;
self.onmessage = async ({ data }) => {
  try {
    if (data.coords) {
      const coords: Float64Array = data.coords;
      const rad = ((data.angle || 0) * Math.PI) / 180,
        a = Math.cos(rad),
        s = Math.sin(rad);
      try {
        const k = await (speed ??= load(
          new URL("./speed.wasm?no-inline", import.meta.url),
        ));
        const b = new Float64Array(k.memory.buffer, k.base(), coords.length);
        b.set(coords);
        if (rad) k.affine(coords.length / 2, a, s, data.x, data.y);
        else k.shift(coords.length / 2, data.x, data.y);
        coords.set(b);
        postMessage({ coords, simd: true }, { transfer: [coords.buffer] });
        return;
      } catch {
        for (let i = 0; i < coords.length; i += 2) {
          const x = coords[i],
            y = coords[i + 1];
          coords[i] = a * x - s * y + data.x;
          coords[i + 1] = s * x + a * y + data.y;
        }
        postMessage({ coords, simd: false }, { transfer: [coords.buffer] });
        return;
      }
    }
    const k = await (studio ??= load(
      new URL("./studio.wasm", import.meta.url),
    ));
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > 8388608) throw Error("Tối đa 8 MiB JSON.");
    const addr = k.base();
    new Uint8Array(k.memory.buffer, addr, bytes.length).set(bytes);
    const n = k.run(bytes.length);
    if (!n)
      throw Error(
        "Kiểm tra hình học 2D, chỉ số, khoảng bắt và kiểu đối tượng.",
      );
    self.postMessage(
      JSON.parse(
        new TextDecoder().decode(new Uint8Array(k.memory.buffer, addr, n)),
      ),
    );
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
