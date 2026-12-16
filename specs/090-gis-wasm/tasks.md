# SPEC 090
- [x] T001 FR-001 FR-002 FR-003 SC-001 Hồ sơ `specs/090-gis-wasm/spec.md` `specs/090-gis-wasm/plan.md` `specs/090-gis-wasm/tasks.md` | check: prerequisites
- [x] T002 FR-001 FR-002 Hình học `tools/gis-wasm/Cargo.toml` `tools/gis-wasm/Cargo.lock` `tools/gis-wasm/src/lib.rs` `packages/workbench/src/gis/localGeometry.wasm` | check: Rust WASM
- [x] T003 FR-003 FR-002 FR-001 Giao diện `packages/workbench/src/gis/packPath.ts` `packages/workbench/src/gis/localGeometry.worker.ts` `packages/workbench/src/gis/LocalGeometry.tsx` `packages/workbench/src/gis/ProjectProcessing.tsx` | check: typecheck and build
- [x] T004 SC-001 Kiểm chứng `scripts/verify-gis-wasm.mjs` `docs/qa/gis/wasm.md` | check: synthetic cases and timings
