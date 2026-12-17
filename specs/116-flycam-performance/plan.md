# Kế hoạch SPEC 116: Flycam nhanh và đủ sản phẩm chuyên nghiệp

Làm theo bốn cụm độc lập, mỗi cụm một nhánh, tệp không chồng nhau. Mỗi cụm mở đầu bằng việc đưa bộ đo của mình vào repo và ghi số gốc trên main, sau đó sửa mã, rồi đo lại liền nhau với main. Không thêm thư viện dựng hình; viết mã mới ngắn nhất đáp ứng FR và SC.

Verification: node scripts/verify-flycam-perf.mjs

Lệnh trên đọc danh sách tệp đã stage do gate truyền qua OV_SPEC_FILES (chạy tay thì kiểm tra hết):
- Luôn chạy `node --test` cho scripts/flycam.test.mjs, scripts/flycam-ui.test.mjs, apps/web/tests/gis-flycam.test.mjs và mọi apps/web/tests/flycam-*.test.mjs, rồi tsc --noEmit của apps/web.
- Khi đổi apps/web, e2e/flycam*, pnpm-lock.yaml: dựng flycam.html vào thư mục tạm rồi chạy e2e/flycam.local.mjs, e2e/flycam.workbench.mjs, e2e/flycam.viewer.mjs (khi có) và e2e/flycam.wasm.mjs (gồm compute, chạy tiếp và S3). Cần lệnh `python` có numpy, OpenCV, Pillow và rasterio đứng đầu PATH.
- Khi đổi tools/flycam: chạy `python -m unittest discover` trong tools/flycam, cần FLYCAM_KERNEL trỏ tới nhân release dựng từ đúng src/main.rs đang stage.
- `DRY=1` chỉ in các bước sẽ chạy.
- e2e/flycam.desktop.mjs cần Electron và nhân Windows nên không chạy trên i7; ghi rõ là chưa kiểm khi đổi tools/flycam/desktop.

## Đo hiệu năng
Mọi số đo chạy trên i7, `nice -n 10`, một việc nặng một lúc, kiểm tra `uptime` (chờ khi tải > 14) và `df -h /` trước mỗi bước; không tải dữ liệu khi đĩa trống dưới 6 GB; dữ liệu mỗi bộ ≤ 600 MB và xóa sau khi đo. Lệnh dài chạy bằng `setsid nohup` rồi đọc nhật ký. Mỗi số là trung vị 3 lần kèm tải 1 phút từng lần; so main và nhánh chạy liền nhau; báo CPU-s, CPU luồng chính, tác vụ dài, số lệnh vẽ và bộ nhớ, không chỉ thời gian hay FPS. Mỗi chế độ nhanh xong trong 10 phút, không tính thời gian chờ tải.
- Khung xem: `node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> <out.json> <kịch bản…>` với `withchrome`; dữ liệu sinh bằng `$GISBIN/python apps/web/bench/flycam-viewer/make-data.py <thư mục>`, thêm TIFF lát ô có tổng quan bằng GDAL của $GISBIN. Chế độ nhanh: điểm 7000, 14000, 2000000; ortho và DSM 8192² ở cả TIFF lát ô và PNG; ortho 10000×9000. Bảng: `node apps/web/bench/flycam-viewer/table.mjs out.json`. Bộ đo gắn mã thật (PointView, RasterView, parseResult) trong bản dựng React profiling, ghi khung đầu, thời gian xử lý thao tác, trễ tới khung thứ hai, tác vụ dài, commit React, heap sau GC, RSS hiển thị và GPU, CPU từng luồng từ trace, số lệnh vẽ khi COUNT=1.
- Xử lý web: `node e2e/flycam.bench.mjs --set <bộ 54 ảnh> --count 24 --runs 3 --tmp <thư mục> --out <json>` với `withchrome`; tự lưu: `--count 12 --autosave` so với không có cờ. Bộ ảnh: `python tools/flycam/bench_set.py <thư mục> --cols 9 --rows 6`. Vi đo: `node e2e/flycam.micro.mjs --photo <ảnh> --only matching,hashing`. Bộ đo ghi thời gian thực, CPU từng tiến trình và luồng, thời gian chờ hàng đợi, đỉnh PSS, byte ghi đĩa, tác vụ dài, trễ nhịp tim, byte structured clone, số worker.
- Xử lý Windows: `python tools/flycam/bench_flight.py make <thư mục> --count 27 --width 4000`, rồi `tools/flycam/bench.sh <nhãn> <nhân> --mode balanced --phase align` và `--mode low --outputs ortho,dsm,dtm,mesh`; vi đo `python tools/flycam/bench_stages.py decode|stereo|small …`, nhân đo bằng `--keep-tile` và `/usr/bin/time`. Không chạy chuỗi đầy đủ cân bằng 54 ảnh trên i7 vì cần 8 đến 10 GB đĩa tạm.

## Cụm và tệp
| Cụm | Task | Tệp được sửa |
|---|---|---|
| viewer | T010 đến T016 | apps/web/src/flycam/viewer/*, apps/web/src/flycam/Results.tsx, apps/web/src/flycam/results.ts, apps/web/package.json, pnpm-lock.yaml, apps/web/tests/flycam-viewer.test.mjs, e2e/flycam.viewer.mjs, apps/web/bench/flycam-viewer/* |
| web-compute | T020 đến T027 | browser.ts, matcher.worker.ts, compute.ts, dense.ts, dense.worker.ts, stereo.ts, surface.ts, recovery.ts, photos.ts, project.ts, georef.ts, quality.ts trong apps/web/src/flycam; tệp mới match.generated.ts, ortho.worker.ts, hash.worker.ts; tools/flycam/build-stereo.mjs, tools/flycam/match.c, tools/flycam/bench_set.py, apps/web/tests/gis-flycam.test.mjs, e2e/flycam.compute.mjs, e2e/flycam.resume.mjs, e2e/flycam.wasm.mjs, e2e/flycam.bench.mjs, e2e/flycam.micro.mjs, e2e/flycam-bench/* |
| desktop-compute | T030 đến T034 | tools/flycam/profiles.py, alignment.py, flight.py, desktop/main.cjs, test_speed.py (mới), bench_flight.py, bench_stages.py, bench.sh |
| parity-desktop | T040 đến T042 | tools/flycam/products.py, src/main.rs, Cargo.toml, Cargo.lock, README.md, package_windows.py, test_flight.py, test_products.py (mới) |
| chờ SPEC 115 | T050 | photos.ts, Workspace.tsx, HostedFlycam.tsx; chỉ làm khi người giữ SPEC 115 đồng ý và sau khi web-compute đã gộp |

Mọi cụm được sửa tasks.md (chỉ dòng task của mình) và research.md (chỉ tiểu mục của mình ở mục 8). Không sửa spec.md hay plan.md trong cụm; khoảng trống mới ghi thành task riêng trong tasks.md.

Thứ tự trong cụm theo số task. Cụm desktop dùng chung bộ đo Windows: desktop-compute đưa vào repo ở T030; trước khi T030 gộp, parity-desktop chép tools/flycam/bench_*.py từ bản sao của đợt kiểm tra vào checkout của mình mà không stage.

## Hợp đồng giữa các cụm
- report.json (FR-1168), mọi trường mới là tùy chọn:
  - `stages: {name: string, seconds: number}[]` theo thứ tự chạy; tên bước dùng chung: inspect, features, matching, align, dense, dem, ortho, finalize, cộng thêm bước riêng nếu có.
  - `fit.markers: {id, role: 'control' | 'check', dx, dy, dz, rays}[]` theo mét trong hệ của kết quả; `fit.cameras: {index, dx, dy, dz}[]` khi `fit.mode` là gps.
  - `config.focalSource: 'user' | 'exif' | 'estimated'`, `config.pairing: 'sequence' | 'gps' | 'all'`, `config.freeMiB` (Windows).
  web-compute (T027) và desktop-compute (T034) ghi; viewer (T016) đọc và kiểm tra trong parseResult. Mỗi bên kiểm thử phần của mình với dữ liệu mẫu theo đúng dạng trên.
- GeoTIFF của web (T026): lát ô 256×256 không nén, tổng quan nội bộ chia đôi tới cạnh ≤ 512 px, giữ thẻ GeoKey, NoData −9999 và thứ tự band hiện tại. Khung xem (T013) đọc bằng geotiff fromBlob và readRasters theo cửa sổ; vẫn đọc được TIFF một dải và PNG của kết quả cũ.
- cloud.ply giữ đầu tệp và 27 byte mỗi điểm (x, y, z float64, màu uint8) ở cả web và Windows; khung xem đọc đúng dạng này.

## Môi trường i7
- `. ~/ov/env.sh`; checkout riêng `~/ov/wt/<thư mục>` clone bằng `--reference ~/ov/OpenViet-Framework`, `pnpm install --frozen-lockfile`.
- Python cho tools/flycam: môi trường riêng có bản ghim requirements.txt, hoặc dùng chỉ đọc ~/ov/wt/perf-desktop-env (Python 3.12, đủ bản ghim, py-spy) bằng cách đặt thư mục bin của nó đứng đầu PATH.
- Nhân: tools/flycam/Cargo.toml trỏ tới ../../../gis/crates/ovg-processing; trên i7 dựng từ bản sao Cargo.toml có đường dẫn tuyệt đối tới OpenVietGis 277af6fb (ví dụ ~/ov/wt/perf-desktop-gis), gói đổi tên để không ghi đè ~/ov/target/release/ov-flycam-kernel của người khác. Không tự đổi Cargo.toml trong repo để trỏ đường dẫn máy.
- Không có GPU: ghi rõ mọi số WebGL là SwiftShader; không kết luận về WebGPU, CUDA, OpenCL.

## Thư viện cần tra Context7 trước khi viết mã
WebGL2 (bộ đệm, gl.POINTS, mất ngữ cảnh), geotiff 3.0.5 (fromBlob, readRasters theo window, getImage theo mức tổng quan), LAS 1.4 (tiêu đề, PDRF 7, VLR WKT), OpenCV (StereoSGBM, setNumThreads), rasterio 1.4 (driver COG, fill.fillnodata), Pillow (Image.draft), pycolmap 3.13 (SpatialPairingOptions, ghi ưu tiên vị trí, ImageReaderOptions), rayon và ortho::Renderer của ovg-processing.

## Không làm trong SPEC này
Không đổi bố cục, trình đơn, cây và khung Ảnh của SPEC 115; không đổi định dạng project.json; không đổi giao thức xuất bản S3 và tệp tải về ngoài các thay đổi FR nêu; không đưa dữ liệu thật vào repo.
