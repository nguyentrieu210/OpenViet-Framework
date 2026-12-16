# OpenViet-Framework Desktop (Tauri 2)

Native desktop shell wrapping `@openviet-framework/web` (the Dockview Workbench) using Tauri 2 with strict minimal capabilities (`core:default` only, no ambient shell or filesystem access).

## Development

Ensure the backend API is running (`cargo run -p ovf-server`), then launch the Tauri desktop window:

```sh
cargo install tauri-cli --version "^2"
cd apps/desktop
cargo tauri dev
```

## Production bundle

```sh
cd apps/desktop
cargo tauri build
```

This runs `corepack pnpm --filter @openviet-framework/web build` and packages `apps/web/dist` into native installers (`.msi`/`.nsis`, `.dmg`, `.deb`/`.AppImage`).

### GIS runtime
The Tauri webview and browser load the same Rust module from web/dist. Run sh build.sh in tools/runtime before building the web bundle. The native Rust unit test and browser tests exercise the same command journal. No filesystem or shell command is exposed to the webview. Local archives require a webview with OPFS support.
