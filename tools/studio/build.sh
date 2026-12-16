#!/bin/sh
set -eu
target=wasm32-unknown-unknown
dest=../../packages/workbench/src/gis
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS='-C link-arg=--max-memory=134217728' cargo build --locked --release --target $target
cp "${CARGO_TARGET_DIR:-target}/$target/release/studio.wasm" "$dest/"
rustc --target $target --crate-type cdylib -O -C target-feature=+simd128 -C strip=symbols speed.rs -o "$dest/speed.wasm"
