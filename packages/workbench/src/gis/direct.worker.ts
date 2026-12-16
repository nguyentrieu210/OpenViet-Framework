export {};
self.onmessage = async ({ data }) => {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > 8388608) {
      self.postMessage({});
      return;
    }
    const { instance } = await WebAssembly.instantiate(
      await (
        await fetch(new URL("./direct.wasm", import.meta.url))
      ).arrayBuffer(),
    );
    const k = instance.exports as unknown as {
      memory: WebAssembly.Memory;
      base(): number;
      run(n: number): number;
    };
    const ptr = k.base();
    new Uint8Array(k.memory.buffer, ptr, bytes.length).set(bytes);
    const n = k.run(bytes.length);
    if (!n) {
      if (["split", "merge"].includes(data.kind)) self.postMessage({});
      else
        self.postMessage({
          error:
            "Hình học không hợp lệ. Kiểm tra đỉnh, vòng trong và thành phần 2D.",
        });
      return;
    }
    self.postMessage({
      shapes: JSON.parse(
        new TextDecoder().decode(new Uint8Array(k.memory.buffer, ptr, n)),
      ),
    });
  } catch {
    self.postMessage({});
  }
};
