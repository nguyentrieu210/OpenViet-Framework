#!/bin/sh
set -eu
dest=../../packages/workbench/src/gis
cargo test --locked --release
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS='-C link-arg=--max-memory=134217728' cargo build --release --locked --target wasm32-unknown-unknown
cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/map_runtime.wasm" "$dest/runtime.wasm"
rustc --target wasm32-unknown-unknown --crate-type cdylib -O -C target-feature=+simd128 -C strip=symbols ../studio/speed.rs -o "$dest/speed.wasm"
