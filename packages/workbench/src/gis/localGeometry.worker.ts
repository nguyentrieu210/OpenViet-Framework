type Kernel = {memory: WebAssembly.Memory; address():number; run(bytes:number):number};
self.onmessage = async ({data}) => {
  try {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > 4194304) return self.postMessage({error:'limit'});
    const response = await fetch(new URL('./localGeometry.wasm',import.meta.url));
    if (!response.ok) throw new Error('module');
    const {instance} = await WebAssembly.instantiate(await response.arrayBuffer());
    const kernel = instance.exports as unknown as Kernel;
    const address = kernel.address();
    new Uint8Array(kernel.memory.buffer,address,bytes.length).set(bytes);
    const length = kernel.run(bytes.length);
    if (!length) return self.postMessage({error:'limit'});
    // The Rust allocator can grow memory during run, invalidating the input view.
    const out = new Uint8Array(kernel.memory.buffer,address,length);
    self.postMessage(JSON.parse(new TextDecoder().decode(out)));
  } catch {
    self.postMessage({error:'runtime'});
  }
};
export {};
