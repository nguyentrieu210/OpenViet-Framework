# Rust and WebAssembly

The Workbench compares decimal operands with the same 38-digit Rust rules as ovf-core. The WebAssembly module has no network calls or host imports.

The checked-in generated JavaScript embeds the small module so existing Vite, Docker and package consumers can build with Node alone. To regenerate after a Rust edit, run these commands at the repository root with the stable Rust toolchain and Node 24.

~~~sh
rustup target add wasm32-unknown-unknown --toolchain stable
node scripts/build-decimal.mjs
node --test packages/workbench/tests/field-values.test.mjs
~~~

Commit the regenerated module with its Rust source. The source digest test detects stale input. The browser must allow WebAssembly compilation. Test the deployed content security policy before rollout.
