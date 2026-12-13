// Official spow v0.7.0 browser bindings and WASM, Apache-2.0 (see spow/LICENSE).
// https://github.com/sebadob/spow/tree/f0dc9ede0e9013ae07e97fcbf21ffab16ce53282/prebuilt/browser/wasm
import * as bindings from './spow/spow-wasm_bg.js';
import binary from './spow/spow-wasm_bg.wasm?url';

self.onmessage = async ({data}) => {
  try {
    const bytes = await (await fetch(binary)).arrayBuffer();
    const {instance} = await WebAssembly.instantiate(bytes, {'./spow-wasm_bg.js': bindings});
    bindings.__wbg_set_wasm(instance.exports);
    instance.exports.__wbindgen_start();
    self.postMessage(bindings.pow_work_wasm(data));
  } catch { self.postMessage(null); }
};
