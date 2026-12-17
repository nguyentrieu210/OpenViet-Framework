# Flycam result-viewer bench (SPEC 116)

Measures the Flycam result viewers in headless Chromium (SwiftShader WebGL2, 1440x900, DPR 1) with the
real components: `ModelView`, `OrthoView`, `DemView`, `ExportPane` from `Results.tsx` and `PhotoPane`
from `Workspace.tsx`, on a large synthetic result. Bench only: nothing here ships. The same page runs on
main and on a branch, so copy this folder into a main worktree to get the baseline.

```sh
. ~/ov/env.sh
# 1. data (about 1 GB, delete after measuring): 16 JPEGs, 8192^2 ortho/DSM as PNG, as tiled deflate
#    GeoTIFF with overviews and as single-strip TIFF like surface.ts, a 10000x9000 PNG, WebP tiles.
#    File names after the folder write only those (the i7 caps one dataset at 600 MB), e.g.
#    ... make-data.py ~/ov/wt/viewer-data ortho.png ortho-strip.tif
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py ~/ov/wt/viewer-data
# 2. bench: builds the page into a temp dir, RUNS fresh browsers per scenario, waits while load > 14
RUNS=3 COUNT=1 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs ~/ov/wt/viewer-data out.json quick
node apps/web/bench/flycam-viewer/table.mjs out.json
```

`cloud.ply` files are generated on the fly by `run.mjs` (`/ply/<n>.ply`), so 20 million points need
no disk.

Scenarios (`run.mjs`):

- `points-7k`, `points-14k`, `points-100k`: report sample only; 30 drag moves and 20 wheels.
- `ply-2m`, `ply-20m`: the 14000-point preview plus a binary `cloud.ply`.
- `ortho-tif`, `ortho-png`, `ortho-strip` (PNG plus single-strip TIFF, as the web writes today),
  `ortho-big` (10000x9000 PNG), `dsm-tif`, `dsm-png`, `dsm-strip`: 3 zoom clicks, 20 wheels, 20 drag
  moves, 3 zoom-out clicks.
- `photos`: 176-photo import and the Photos pane.
- `reopen`: the same 176 photos saved as a web `.ovfly` and reopened with `openProject`, then the Photos pane.
- `las-2m`: `cloud.las` from 2 million points through the export pane; `PDAL=<pdal>` adds `pdal info --summary`.
- `gl-1m`: the WebGL2 prototype in `gl-points.ts`; `probe`: WebGL/WebGPU adapter and decode costs.

`quick` (SC-1161, under 10 minutes on the i7) is `points-7k points-14k ply-2m ortho-tif ortho-png
ortho-strip ortho-big dsm-tif dsm-png dsm-strip`.

Output: `summary` holds medians over runs, `results` every run with its 1-minute load. Per scenario:
first view (until no view is `[data-busy]`, then two frames; for `ply-*` also the preview and the first
frame from the whole cloud), per input (inputs start 1.5 s after navigation, past Chromium's teardown
of the initial about:blank widget, which stalls the page for about 0.4 s on SwiftShader) the time to
the second animation frame (p50, p95) and until the
view is complete again, page main-thread CPU per input from the trace, long tasks (50 ms or more),
React commits, JS heap after GC, renderer and GPU process RSS, and with `COUNT=1` 2D/WebGL calls per
input from one extra instrumented run.
