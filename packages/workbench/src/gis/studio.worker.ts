export {};
self.onmessage = async ({ data }) => {
  try {
    if (data.coords) {
      const coords: Float64Array = data.coords;
      try {
        const { instance } = await WebAssembly.instantiate(
          await (
            await fetch(new URL("./speed.wasm?no-inline", import.meta.url))
          ).arrayBuffer(),
        );
        const k = instance.exports as any;
        const b = new Float64Array(k.memory.buffer, k.base(), coords.length);
        b.set(coords);
        k.shift(coords.length / 2, data.x, data.y);
        coords.set(b);
        self.postMessage({ coords, simd: true });
        return;
      } catch {
        for (let i = 0; i < coords.length; i += 2) {
          coords[i] += data.x;
          coords[i + 1] += data.y;
        }
        self.postMessage({ coords, simd: false });
        return;
      }
    }
    const { instance } = await WebAssembly.instantiate(
      await (
        await fetch(new URL("./studio.wasm", import.meta.url))
      ).arrayBuffer(),
    );
    const k = instance.exports as any;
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
