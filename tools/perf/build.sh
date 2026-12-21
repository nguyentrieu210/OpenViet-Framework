#!/bin/bash
set -eu
cd "$(dirname "$0")"
export RUSTUP_TOOLCHAIN=nightly-2025-10-01
export RUSTFLAGS="-C target-feature=+atomics,+bulk-memory,+simd128 -C link-arg=--shared-memory -C link-arg=--max-memory=1073741824 -C link-arg=--import-memory -C link-arg=--export=__wasm_init_tls -C link-arg=--export=__tls_size -C link-arg=--export=__tls_align -C link-arg=--export=__tls_base"
cargo build --locked --target wasm32-unknown-unknown -Zbuild-std=std,panic_abort --release
wasm-bindgen --target web --no-typescript --out-dir ../../apps/web/public/assets/perf204 target/wasm32-unknown-unknown/release/ovperf.wasm
# Same-origin worker modules work with worker-src 'self' and require no blob exception.
sed -i -e 's/\r$//' -e '/\/\/ Self-spawn/,/let url = URL.createObjectURL/c\      const url = import.meta.url;' -e '/URL.revokeObjectURL/d' ../../apps/web/public/assets/perf204/snippets/*/src/workerHelpers.no-bundler.js
