set -eu
cargo test --locked --release
CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS='-C link-arg=--max-memory=1073741824' cargo build --release --locked --target wasm32-unknown-unknown
install -m644 "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/project_store.wasm" ../../apps/web/public/assets/project113v1.wasm
