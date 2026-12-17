# Nghiên cứu SPEC 116: số đo gốc và nguyên nhân

Bốn đợt đo chỉ đọc mã và đo trên i7 (ubuntu-sv-lts) tại main b4d4e88, ngày 17/12/2026. Không sửa mã ứng dụng. Đã đối chiếu lại trên main 81d6e6b (sau SPEC 115): các tệp xử lý web và tools/flycam không đổi; Scene và Raster chuyển nguyên vẹn vào ModelView, OrthoView, DemView của Results.tsx; ảnh thu nhỏ của khung Ảnh mới (Workspace.tsx, Thumb) vẫn tạo URL từ tệp ảnh gốc.

## Điều kiện chung
- Máy: VM 8 vCPU Intel i7-14700T, 15 GB RAM, dùng chung với khoảng 10 agent và production. Tải 1 phút dao động 3 đến 44 trong lúc đo. Mỗi số là trung vị 3 lần, ghi tải lúc bắt đầu.
- Không có GPU: /dev/dri chỉ có card0 (root:video), không có renderD128, user ubuntu không thuộc nhóm video. WebGL2 chạy ANGLE Vulkan SwiftShader, MAX_TEXTURE_SIZE 8192. WebGPU chỉ có bộ chuyển SwiftShader khi bật --enable-unsafe-webgpu và chậm hơn CPU nhiều lần, nên không đo được đường GPU thật.
- Trình duyệt: Playwright 1.66, Chromium 160 headless shell, 1440×900, DPR 1, hardwareConcurrency 8, deviceMemory 16, crossOriginIsolated false.
- Dữ liệu tổng hợp, mô tả ở từng mục; ảnh và raster thật của drone có entropy cao hơn nên chi phí giải mã thật cao hơn.
- Vì tải dao động, so sánh bằng tỉ lệ giữa hai bản chạy liền nhau, CPU-s và CPU luồng chính. Thời gian khung trên SwiftShader là cận dưới bi quan.

## 1. Khung xem kết quả
Dữ liệu: 16 JPEG 4000×3000 khác nhau nhân thành 176 tệp khác SHA-256; ortho.png 8192×8192 RGBA (62 MB), dsm.png và dtm.png (42 MB) cùng thang màu và alpha NoData của surface.ts; đám mây khảo sát 480×330 m UTM, 176 camera lưới 16×11. Mã thật Results, Film, parseResult, inspectPhoto gắn vào bản dựng React profiling.

| Kịch bản | Số đo gốc | Tải |
|---|---|---|
| 3D 7000 điểm (giới hạn điểm thưa) | khung đầu 126 ms; kéo 15 ms xử lý, 22 ms tới khung (p95 60); CPU luồng chính 15 ms mỗi thao tác; 7176 fillRect và 176 fillText mỗi khung; heap 4 đến 5 MiB; RSS hiển thị 139 MiB, GPU 148 MiB | 12,5 đến 12,7 |
| 3D 14000 điểm (giới hạn mẫu dày) | khung đầu 226 ms; kéo 27/34 ms (p95 80); cuộn 25/32 ms; CPU 29 ms mỗi thao tác | 11,9 đến 13,5 |
| 3D 100000 điểm | khung đầu 6577 ms (606, 6577, 6787); kéo 207/213 ms (p95 376); cuộn 280/286 ms (p95 728); CPU 205 ms mỗi thao tác; cả 25 thao tác là tác vụ dài | 11,5 đến 14,0 |
| 3D 1000000 điểm | khung đầu 67,2 s; parseResult 272 ms; gắn 3,8 s; kéo trung vị 3,5 s, p95 88,9 s; cuộn 4,9 s; CPU 2833 ms mỗi thao tác; tác vụ dài nhất 88,9 s; heap 154 MiB; RSS 316 + 359 MiB | 11,9 đến 14,0 |
| 3D 5000000 điểm | không chạy: 1000000 điểm đã treo tab nhiều phút | |
| Nguyên mẫu WebGL2 1000000 điểm (chờ raster mỗi khung) | khung đầu 394 ms; kéo 461 ms gồm raster SwiftShader (p95 866); CPU luồng chính 2 ms mỗi thao tác; 2 lệnh drawArrays; heap 3 MiB; RSS 160 + 169 MiB | 11,8 đến 13,7 |
| Nguyên mẫu WebGL2 5000000 điểm | khung đầu 7,5 s (2,0 đến 10,0); kéo 4,2 s (p95 6,0 s); CPU 4 ms mỗi thao tác; RSS 205 + 244 MiB | 11,9 đến 13,9 |
| Ortho PNG 8192² mở | 2 khung sau khi ảnh nạp: 673 ms; giải mã xong 1463 ms sau khi gắn (1337 ms giải mã); RSS hiển thị 573 MiB | 11,1 đến 11,4 |
| Ortho phóng (6 lần) và dịch (16 lần cuộn) | khung khi bấm phóng trung vị 23 ms, p95 784 ms; giải mã lại 64 MP mỗi lần chạy (782 ms); khóa luồng chính 1434 ms; tác vụ dài nhất 774 ms; dịch 16 ms; RSS cuối 451 + 295 MiB | 11,1 đến 11,4 |
| DSM PNG 8192² | mở 679 ms, giải mã xong 1317 ms; phóng p95 688 ms; dịch 17 ms; RSS 429 + 294 MiB | 11,2 đến 11,3 |
| Giải mã | createImageBitmap PNG 8k 853 ms, 256 MiB RGBA; 24 ô WebP 256² (một màn hình) 14 ms | 12,4 |
| Nhập 176 ảnh (inspectPhoto tuần tự) | 17,0 s (15,9 đến 18,8), khoảng 97 ms mỗi ảnh; giải mã 13,1 s | 11,6 đến 13,1 |
| Lật trang dải ảnh (7 ảnh mỗi trang, 24 lần) | trung vị 404 ms (363 đến 691); thao tác tới khung 488 ms, p95 981 ms; 165 lần giải mã ảnh gốc 28970 ms CPU, khoảng 176 ms mỗi ảnh 102×55 px; RSS 313 lên 467 MiB | |
| createImageBitmap(file, {resizeWidth: 128}) | 104 ms mỗi ảnh, vẫn giải mã đủ 12 MP | |

## 2. Xử lý trên trình duyệt
Dữ liệu: bench_set.py dựng từ cảnh fixture.py, lưới 9×6 theo tuyến rắn, cách 4 m (chồng phủ khoảng 90%), 4000×3000, nhiễu ±6, JPEG q92 có GPS WGS84, 54 ảnh 142 MiB; dùng 40 hoặc 12 ảnh đầu. Mặc định cân bằng: cạnh 1800, 4 luồng, RAM 4 GB, cặp liên tiếp (316 cặp với 40 ảnh), dựng dày 1800 px (49 cặp), DEM ×1, Ortho theo nguồn (3200 px), định vị GPS, tiêu cự 3600. Chromium --disable-gpu, hồ sơ trên đĩa.

| Kịch bản | Số đo gốc | Điều kiện |
|---|---|---|
| Toàn chuỗi 40 ảnh, host rảnh (A2) | 266,8 s (256,4 đến 274,1); 697 CPU-s, trung bình 2,61 trên 8 nhân; tỉ trọng: đặc trưng 27%, ghép 27%, căn 21%, dày 12%, hoàn tất 7%, Ortho 4% | tải 3,7 đến 6,8 |
| Cùng chuỗi khi host bận (A) | 498,5 s; 812 CPU-s; 1,63 nhân | tải 12,4 đến 15,8 |
| Kiểm tra ảnh | 2,4 s cho 40 ảnh, tuần tự | A2 |
| Đặc trưng | 72,4 s; 265 CPU-s (6,6 mỗi ảnh); 3,66 nhân; 20 lần tạo worker SIFT; đỉnh PSS 3,4 GB | A2 |
| Ghép (CPU, liên tiếp) | 71,0 s; 281 CPU-s = 0,89 CPU-s mỗi cặp; 3,95 nhân; 185 MB mô tả điểm sao chép qua structured clone | A2 |
| Ghép tất cả cặp (C) | 248,4 s; 730 CPU-s cho 780 cặp; 457 MB sao chép; điểm liên kết 6775 so với 6101 (+11%) | tải 10,8 đến 21 |
| Căn ảnh (GLOMAP trong colmap-wasm) | 55,1 s ở 1,02 nhân | A2 |
| Dựng dày (49 cặp) | 31,4 s; 57,7 CPU-s; 1,81 nhân; worker điều phối 21,3 CPU-s, 4 worker quét mỗi cái 7,1 đến 7,7 CPU-s; 45990152 điểm, cloud.ply 1,24 GB | A2 |
| DEM, Ortho, hoàn tất | DEM 3,9 s; Ortho 11,9 s, luồng chính bận 83%, 40 tác vụ dài 9,2 s, dài nhất 401 ms; hoàn tất 17,7 s, luồng chính bận 98%, 158 tác vụ dài 16,6 s (băm cloud 1,24 GB bằng @noble/hashes) | A2 |
| Khóa luồng chính mỗi lần chạy | tác vụ dài tổng 27,2 s, trễ nhịp tim tệ nhất 391 ms; khi bận 34,2 s và 673 ms | A2, A |
| 6 worker (D2, profile 8 luồng bị giảm còn 6) | đặc trưng 63,1 s (−13%); ghép 55,4 s (−22%); đỉnh PSS 4,9 GB (khoảng 0,77 GB mỗi worker SIFT) | tải 3,7 đến 8,7 |
| Tự lưu, 12 ảnh (B3 bật, B4 tắt) | 76,8 s so với 66,9 s (+15%); ghi đĩa 1598 MB so với 63 MB: dày 705 MB, Ortho 759 MB, đặc trưng và bản sao ảnh 90 MB; 60 giao dịch strict, 14 đến 27 ms mỗi cái | tải 3,6 đến 10,8 |
| Vi đo: quét mặt phẳng 1800×768, 71 mức | JS 1221 ms; WASM SIMD 1 luồng 121 ms (10×); 4 worker 51 ms; 8 worker 43 ms; WebGPU SwiftShader 7883 ms | tải 5,8 đến 13 |
| Vi đo: ghép một cặp CPU | 222 ms ở 1400², 952 ms ở 2400², 2177 ms ở 4096² | |
| Vi đo: băm, giải mã, IndexedDB | SHA-256 256 MiB: noble 3766 ms (68 MB/s), crypto.subtle 361 ms (710 MB/s); giải mã 4000×3000 đủ 56 ms, thu 128 px 55 ms, thu 1800 px 91 ms; thu nhỏ và mã hóa lại JPEG trong browser.ts 112 ms mỗi ảnh; giao dịch strict nhỏ 2,0 ms, relaxed 0,25 ms, Blob 8 MiB strict 21,6 ms | |

## 3. Xử lý trên Windows (đo bằng Python trên Linux)
Môi trường: Python 3.12.16, đúng bản ghim của tools/flycam/requirements.txt (pycolmap 3.13.0 CPU, opencv-python-headless 4.12.0.88, numpy 2.2.6, rasterio 1.4.4), bỏ gói chỉ cho Windows và OpenCL. Nhân Rust dựng từ b4d4e88 với OpenVietGis 277af6fb ở cả debug (như README hướng dẫn) và release. Dữ liệu: cảnh fixture phóng lên 4000×3000 có mốc, bộ 54 ảnh (279 MB) và 27 ảnh, không có GPS trong EXIF.

| Kịch bản | Số đo gốc | Điều kiện |
|---|---|---|
| Căn ảnh, cân bằng (1800 px, 4 luồng, OMP 2), 54 ảnh | trung vị 289,6 s (289,9, 177,0, 289,6): giải mã 12,0 s ở 1 nhân; SIFT 55,5 s, đỉnh RSS 2,96 GB; ghép 47,5 s; mapping và undistort 147,2 s; 54/54 ảnh, khoảng 42960 điểm liên kết, 0,256 px | tải 4,2 đến 6,7 |
| Cùng kịch bản khi host bận | 418,6 s; mapping 1,4 đến 1,5 nhân trên 4 | tải 13,5 lên 20 đến 40 |
| 8 luồng (tùy chỉnh 1800, 8, 8, 768), xen kẽ với 4 luồng | 172,2 s (227,5, 148,4, 172,2); nhanh hơn theo cặp 1,27×, 1,19×, 1,68×; SIFT 37,0 s; ghép 36,1 s; đỉnh RSS 5,74 GB; cùng 54/54 và 0,256 px | tải 2,8 đến 11,7 |
| Chuỗi đầy đủ chế độ tiết kiệm (960 px, 2 luồng), 27 ảnh | nhân release 86,5 s; nhân debug 118,1 s; 19,4 triệu điểm dày cho lưới 532×286 (khoảng 127 điểm mỗi ô DSM); bộ đệm chiều sâu 595 MB | tải 4,7 đến 13,3 |
| Phân bố thời gian (py-spy, cProfile) | trích đặc trưng 32,5%, mapping 28,9%, ghép 16,8%, stereo khoảng 8%, giải mã 4,4%; khoảng 78% thời gian luồng chính nằm trong pycolmap | tải 5,7 đến 18 |
| Giải mã và thu nhỏ 54 ảnh về 1800 px | hiện tại 12,9 s; PIL draft 6,3 s; 8 luồng 2,9 s; 8 luồng với draft 1,56 s (8,3×); draft lệch trung bình 1,05 mức xám, p99 4 | tải 4 đến 10 |
| Bộ nhớ SIFT mỗi luồng | cạnh 1800: 795 MB với 1 luồng, 1485 MB với 2, khoảng 0,69 GB mỗi luồng; cạnh 3200: 2285 và 4458 MB, khoảng 2,17 GB mỗi luồng | tải 5 |
| 4096 so với 8192 đặc trưng | ghép 66 so với 168 CPU-s; mapping 61,3 so với 114,5 s; đều 54/54; điểm liên kết 20,6 nghìn so với 43,0 nghìn | tải 5 đến 9, một lần |
| Cặp theo không gian k=20 | 638 cặp so với 261 cặp liên tiếp; ghép 91,1 so với 44,5 s; mapping 282,9 so với 114,5 s; đều 54/54 (bộ tổng hợp mọi ảnh đều chồng nhau) | tải 5 đến 7, một lần |
| Stereo, 12 trong 77 cặp | 1 worker × 4 luồng cv2: 0,74 s mỗi cặp (SGBM 44%, numpy đơn luồng 20%, đọc PNG 15%); 4 worker × 2 luồng: 1,49×, RSS 417 lên 785 MB; mỗi cặp 1,73 triệu điểm, npz 46,7 MB | tải 13 |
| Nhân Rust mỗi ô (lưới 1024×571, 16 camera 960×720) | debug 1,96 s; release 0,40 s (4,9×); release với ortho::Renderer 0,25 s; ortho trùng byte | tải 9 |
| Chi phí Python trong vòng ô | chuẩn bị 16 camera (PNG sang RGB thô) 1,16 s và ghi 111 MB mỗi ô; ghi OBJ 768² bằng np.savetxt 3,43 s; ghi PNG 80 ms, đọc 53 ms mỗi ảnh | tải 12 đến 13 |

## 4. Đối chiếu tính năng với Metashape Professional
Chạy bản Windows không giao diện trên bộ mốc 8 ảnh 800×600, chế độ tiết kiệm, 3 lần (tải 6,9 đến 16,1): 31,0 s; 8/8 camera, 0,11 px, 3,556 triệu điểm dày, 126,9 nghìn mặt, độ phủ 0,771, RMSE điểm kiểm 9,4e-5 m ngang và 3,9e-4 m đứng. Kiểm tra sản phẩm: GeoTIFF của Windows lát ô 256 và nén deflate nhưng chưa phải COG, không có tổng quan, NoData là NaN trong khi README ghi −9999; GeoTIFF của web một dải không nén; không có LAS, phân loại hay độ tin cậy điểm; texture.png 317×266 px bằng lưới DEM; không có báo cáo PDF hay sai số từng camera. Chuyển COG bằng rasterio mất 0,01 đến 0,06 s; PDAL ghi LAS 1,6 s và LAZ 2,5 s (8,9 MB so với PLY 96 MB).

Đã có: nhập và lọc ảnh trùng, điểm kiểm độc lập, DSM và DTM ước tính, xuất bản WebP lên S3 (Metashape không có sẵn). Thiếu hoặc một phần ở mức P1: chọn cặp theo GPS, tiêu cự từ EXIF, bảng sai số từng mốc và camera, COG có tổng quan, NoData thống nhất, lấp lỗ DEM, LAS, đo cao độ, thể tích và mặt cắt, Ortho có che khuất và hòa trộn, mô hình ống kính đầy đủ, bình sai có mốc, gợi ý vị trí mốc, VN-2000 trong phép khớp trên trình duyệt. SPEC này làm các mục có thể kiểm tra trên i7; phần còn lại ghi ở mục Để sau của spec.md.

OpenVietGis ovg-processing (277af6fb) đã có nhiều khối chưa dùng: cog.rs, las14.rs, point_ground.rs, camera_opt.rs, xmp.rs, ortho_mosaic.rs, seam.rs, multiband.rs, contours.rs, terrain_analysis.rs, mesh_decimate.rs, glb_export.rs, tileset.rs, report_pdf.rs, vertical_grid.rs, gnss_ppk.rs. Mỗi khối cần ca nghiệm thu riêng khi nối vào.

## 5. Nguyên nhân
Khung xem
- V1 (cao): Results.tsx Scene vẽ bằng Canvas 2D trên luồng chính mỗi pointermove và wheel, không gom theo requestAnimationFrame. Mỗi lần vẽ tạo n đối tượng và mảng phần còn lại, sắp xếp n điểm theo độ sâu bằng JavaScript, tạo chuỗi màu CSS và gọi fillRect cho từng điểm, quét lại n điểm để tìm camera, đặt lại kích thước canvas; vẽ hai lần khi gắn. Đo: n + 176 fillRect mỗi khung, CPU 15 ms ở 7000, 205 ms ở 100000, 2833 ms ở 1000000 điểm.
- V2 (cao): khung xem chỉ nhận mẫu number[][] trong report.json: 7000 điểm thưa (browser.ts, flight.py) hoặc 14000 điểm mẫu dày (dense.worker.ts). Đám mây đầy đủ chỉ có trong cloud.ply (nhị phân với điểm dày) và không bao giờ được hiển thị. parseResult kiểm từng véc-tơ: 272 ms và 154 MiB heap ở 1000000 điểm.
- V3 (cao): Raster hiện cả ảnh bằng một img của PNG đầy đủ, phóng bằng phần trăm CSS qua nút + − (tối đa 8×), không cuộn phóng, không kéo, không ô, không tổng quan. Mở phải đợi giải mã 64 MP (256 MiB RGBA), mỗi lần đổi tỉ lệ giải mã lại cả ảnh. surface.ts cho Ortho tới 16000 px mỗi cạnh, vượt MAX_TEXTURE_SIZE 8192. DEM là PNG màu dựng sẵn nên không đổi thang màu, không bóng địa hình, không đọc cao độ dù dsm.tif có float32.
- V4 (trung bình): ảnh thu nhỏ nạp JPEG 12 MP cho ô 102×55 px; lúc nhập đã giải mã 128 px rồi bỏ; nhập tuần tự từng ảnh (HostedFlycam.tsx, tệp của SPEC 115).
- V5 (thấp): React không phải nút cổ chai (0 lần commit khi xoay). Results gắn lại khi đổi bước, danh sách ảnh không ảo hóa (tệp của SPEC 115).

Xử lý trên trình duyệt
- W1 (cao): bể worker cố định 4 (project.ts, browser.ts lấy min với defaultWorkers của colmap-wasm tối đa 6 và RAM), các bước khác một luồng, trung bình 2,6 trên 8 nhân khi host rảnh.
- W2 (cao): matcher.worker.ts là vòng lặp JavaScript vô hướng trên mô tả 128 byte, khoảng 0,9 CPU-s mỗi cặp ở 2400 đặc trưng; cặp lấy theo thứ tự tệp (cửa sổ 8 và bước nhảy 16, 32, 64) hoặc tất cả O(n²), không dùng GPS; mỗi cặp sao chép hai mảng mô tả và một lần đọc, một lần ghi strict IndexedDB.
- W3 (cao): căn ảnh GLOMAP chạy một worker một luồng (colmap-wasm không có bản pthreads; site không gửi COOP/COEP).
- W4 (trung bình): dựng dày xử lý từng cặp; một worker điều phối làm nắn ảnh, Census, lọc và tạo điểm bằng JavaScript trong khi worker quét SIMD chờ; không hợp nhất điểm nên 40 ảnh cho 46,0 triệu điểm, 300 ảnh sẽ khoảng 9 GB.
- W5 (trung bình): luồng chính bị khóa ở vòng chiếu Ortho (surface.ts) và lúc băm mọi tệp ở bước hoàn tất bằng @noble/hashes 68 MB/s.
- W6 (trung bình): tự lưu ghi khoảng 130 MB mỗi ảnh: từng khối điểm của cặp, rồi cả đám mây, dấu chân Ortho 8 byte mỗi ô cho từng ảnh, bản sao ảnh, mỗi phần một giao dịch strict.
- W7 (thấp): chuẩn bị đặc trưng giải mã, thu nhỏ và mã hóa lại JPEG trên luồng chính theo lô, mỗi lô tạo worker colmap-wasm mới (nạp WASM 7 MB) và giải mã lại.
- W8 (thấp): mỗi ảnh giải mã đủ cỡ ít nhất 5 lần; vài mảng lớn bị sao chép thay vì chuyển (dense.ts terrain 24,5 MB, mô tả điểm).
- W9 (thấp): không có bước thô trước tinh: quét toàn dải thị sai ở cỡ đầy đủ, đường WebGPU tạo bộ đệm cho từng dải.

Xử lý trên Windows
- D1 (cao): căn ảnh COLMAP chiếm phần lớn thời gian; ngân sách 8192 đặc trưng quyết định chi phí ghép và mapping; mapping chỉ dùng 1,4 đến 2,4 trên 4 nhân.
- D2 (cao): giới hạn luồng cứng 2, 4, 8 theo chế độ (profiles.py), Electron đặt OMP_NUM_THREADS=2 (desktop/main.cjs), cv2 theo cùng số. Khóa bộ đệm căn ảnh gồm số luồng (flight.py) nên đổi luồng sẽ tính lại căn ảnh một lần.
- D3 (cao): mô hình RAM giả định 384 MB mỗi luồng trong khi đo được 0,69 GB ở 1800 px và 2,17 GB ở 3200 px, nên chế độ cao trên máy 16 GB còn khoảng 10 GB trống chọn 8 luồng và cần khoảng 17 GB.
- D4 (trung bình): giải mã ảnh, vòng stereo và vòng ô là vòng Python một luồng; không dùng JPEG draft.
- D5 (trung bình): README và BUILD.txt hướng dẫn dựng nhân debug; tools/flycam/Cargo.toml là workspace riêng không có [profile.release]; main.rs gọi ortho::render tuần tự dù ovg-processing có Renderer dùng rayon.
- D6 (trung bình): bộ đệm chiều sâu float64 không nén, đọc ba lần; PLY và tệp chia ô float64 cùng cỡ; phần lớn điểm bị bỏ khi lấy max, min theo ô DSM.
- D7 (trung bình): mỗi ô chuẩn bị lại ảnh camera, gọi tiến trình nhân mới và ghi OBJ dạng văn bản bằng np.savetxt; với nhân release, chi phí Python lớn hơn chính nhân.
- D8 (thấp): mỗi ảnh đã căn ghi lại PNG và giải mã lại nhiều lần, kể cả khi không có méo.
- D9 (trung bình): khoảng trống so với Metashape ảnh hưởng tốc độ và chất lượng: PIL lưu lại ảnh làm mất EXIF và GPS nên không dùng được ưu tiên vị trí; cặp chỉ liên tiếp hoặc tất cả; Ortho và DEM thô hơn GSD ảnh 2 đến 3 lần; chiều sâu từ cặp không hợp nhất; bản pip của pycolmap không có CUDA nên không có PatchMatch.

## 6. Ước tính chưa đo
Các mức lợi sau là suy luận từ số đã đo, chưa đo trực tiếp: khung xem raster theo ô (dựa trên 14 ms giải mã 24 ô), lật trang và nhập ảnh với ảnh thu nhỏ có sẵn, ghép bằng WASM SIMD (dựa trên tỉ lệ 10× của bộ quét), cặp theo GPS, dựng dày song song và hợp nhất, Ortho trong worker, giảm byte tự lưu, stereo song song trên máy 8 nhân rảnh, mọi thời gian khung trên GPU thật. Chỉ số worker trên web (D2) và tốc độ băm bằng crypto.subtle là đã đo.

## 7. Bộ đo của đợt kiểm tra
Bản sao trên i7, chưa commit, dùng làm điểm xuất phát cho FR-1161:
- Khung xem: ~/ov/wt/perf-viewer/apps/web/bench/flycam-viewer/ (README.md, make-data.py, main.tsx, gl-points.ts, index.html, run.mjs, table.mjs); số gốc ~/ov/wt/perf-viewer-before.json. Dữ liệu khoảng 190 MB, sinh trong 2 phút. Kịch bản 1000000 điểm mất khoảng 5 phút mỗi lần nên không vào chế độ nhanh.
- Xử lý web: ~/ov/wt/perf-webcompute/ (e2e/flycam.bench.mjs, e2e/flycam.micro.mjs, e2e/flycam-bench/{index.html, main.ts, micro.html, micro.ts}, tools/flycam/bench_set.py); kết quả thô ~/ov/wt/perf-webcompute-tmp. 40 ảnh mất khoảng 4,5 phút mỗi lần khi rảnh nên chế độ nhanh dùng 24 ảnh.
- Xử lý Windows: ~/ov/wt/perf-desktop/tools/flycam/ (bench_flight.py, bench_stages.py, bench.sh, spy_summary.py); môi trường ~/ov/wt/perf-desktop-env; nhân ~/ov/wt/perf-desktop-kernel/bin/{debug, release, release-par}; kết quả ~/ov/wt/perf-desktop-runs.
- Đối chiếu tính năng: probe.py, stages.py, export-feasibility.sh, gpu-probe.mjs (bản sao trong thư mục tạm của phiên điều phối).
Đọc các thư mục trên ở chế độ chỉ đọc; mỗi cụm chép phần cần dùng vào checkout của mình.

## 8. Kết quả sau thay đổi
Mỗi cụm ghi số đo của mình vào đúng tiểu mục dưới đây: lệnh, commit, tải từng lần, trung vị của main và của nhánh chạy liền nhau.

### Khung xem
Lệnh trên i7 (SwiftShader, 1440×900, DPR 1, Chromium 160.0.8195.19, `nice -n 10`, mỗi kịch bản 3 trình duyệt mới, COUNT=1 thêm một lần đếm lệnh vẽ):
```sh
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu>   # 545 MB, đã xóa sau khi đo
RUNS=3 COUNT=1 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json quick
node apps/web/bench/flycam-viewer/table.mjs out.json
```
Main là 4347212 (main 81d6e6b cộng hồ sơ spec) trong worktree tách rời có chép cùng bộ đo; nhánh là 06a8243 (mã khung xem). Lần đo cuối chạy liền nhau: main 20:44 đến 20:48 (4 phút 16 giây), nhánh 20:48 đến 20:51 (2 phút 54 giây), cả hai dưới 10 phút. Bộ đo bắt đầu thao tác 1,5 s sau khi điều hướng: vết Chromium cho thấy khi tắt widget about:blank ban đầu (1 s sau điều hướng) luồng chính của trang chờ GPU khoảng 0,4 s trên SwiftShader, làm p95 cuộn của nhánh vọt lên 420 đến 520 ms trong khoảng một phần ba số lần chạy TIFF lát ô trước khi sửa.

Số gốc main ở chế độ nhanh và nhánh, trung vị 3 lần:

| Kịch bản | Main | Nhánh | Tải 1 phút main / nhánh |
|---|---|---|---|
| 3D 7000 điểm | khung đầu 97,6 ms; CPU luồng chính 9,9 ms mỗi thao tác; kéo p95 16,7 ms; 7176 fillRect và 176 fillText mỗi thao tác | khung đầu 64,9 ms; CPU 1,2 ms; kéo p95 16,9 ms; 2 drawArrays | 3,8 đến 5,4 / 4,9 đến 5,1 |
| 3D 14000 điểm | 126 ms; CPU 21,6 ms; kéo p95 25,3 ms | 77,5 ms; CPU 1,6 ms; kéo p95 17,0 ms | 5,9 đến 8,8 / 4,6 đến 4,7 |
| cloud.ply 2000000 điểm | chỉ vẽ mẫu 14000 điểm: 99,9 ms; CPU 17,7 ms | bản xem trước 48 ms, khung đầu từ đám mây đầy đủ 366 ms, nạp và vẽ đủ 1666 ms (917 đến 1730); CPU 2,1 ms; p95 20,1 ms; tác vụ dài nhất 54 ms; heap 5/6 MiB; RSS 187 + 191 MiB; 14 drawArrays mỗi thao tác (các khung tinh dần, theo mã 2 lệnh mỗi khung) | 8,1 đến 8,5 / 4,6 đến 5,3 |
| Ortho 8192² TIFF lát ô có tổng quan | main chỉ có PNG: khung 296 ms, giải mã xong 879 ms; phóng p95 607 ms; tác vụ dài 592 ms; RSS 962 + 896 MiB | ô thấy được 234 ms; p95 mọi thao tác 28,6 ms (phóng 30,1, cuộn 17,9, kéo 19,9); tác vụ dài nhất 55 ms; RSS 401 + 183 MiB (0,31 × main) | 7,5 đến 8,1 / 5,6 đến 6,1 |
| Ortho PNG 8192² | 331 ms, giải mã xong 992 ms; phóng p95 609 ms; RSS 960 + 896 MiB | 1083 ms; p95 31,0 ms; tác vụ dài nhất 57 ms; RSS 669 + 181 MiB (0,46 ×) | 7,2 đến 7,8 / 6,7 đến 7,1 |
| Ortho PNG 10000×9000 | 500 ms, giải mã xong 1423 ms; phóng p95 865 ms; tác vụ dài 850 ms; RSS 552 + 392 MiB | 1083 ms; p95 31,3 ms; không tác vụ dài; RSS 828 + 183 MiB (1,07 ×) | 7,0 đến 7,1 / 6,6 đến 6,8 |
| DSM 8192² TIFF lát ô float32 | main chỉ có PNG: 394 ms, giải mã xong 608 ms; phóng p95 495 ms; RSS 938 + 897 MiB | ô thấy được 250 ms (250, 284, 250); p95 29,4 ms; không tác vụ dài; RSS 411 + 184 MiB (0,32 ×) | 6,3 đến 6,7 / 6,1 đến 6,5 |
| DSM PNG 8192² | 297 ms, giải mã xong 695 ms; phóng p95 359 ms; RSS 936 + 873 MiB | 733 ms; p95 31,4 ms; không tác vụ dài; RSS 671 + 191 MiB (0,48 ×) | 5,2 đến 5,9 / 5,3 đến 6,0 |
| DSM TIFF một dải 4096² (sai cỡ: bộ đo cũ ghi 4096², main vẫn hiện PNG 8192²; đo lại 8192² ở mục dưới) | 67 ms, giải mã xong 536 ms; phóng p95 396 ms; RSS 938 + 878 MiB | 517 ms; p95 30,1 ms; không tác vụ dài; RSS 357 + 171 MiB (0,29 ×) | 4,8 đến 5,4 / 4,7 đến 5,0 |

Khung đầu raster của main là lúc thẻ img hiện, trước khi giải mã xong; của nhánh là khi các ô thấy được đã vẽ. Lần đo liền nhau trước đó (cùng mã, bộ đo chưa chờ 1,5 s, main tải 5,7 đến 13,3, nhánh 7,0 đến 10,1) cho cùng xu hướng, trừ DSM TIFF lát ô 350 ms (417, 300, 350) ở tải khoảng 8; ở tải khoảng 2 là 233 ms. Ngưỡng 300 ms của SC-1163 vì vậy chưa vững khi host bận.

Lần chạy riêng trên nhánh:
- cloud.ply 20000000 điểm (1 lần, tải 4,0): “Hiển thị 5.000.000 / 20.000.000 điểm”; khung đầu từ đám mây 967 ms, vẽ đủ 2250 ms; CPU 3,5 ms mỗi thao tác; không tác vụ dài; heap 5/6 MiB; RSS 232 + 257 MiB.
- las-2m (3 lần, tải 3,9 đến 7,7, `PDAL=$GISBIN/pdal`): chuyển cloud.ply 2000000 điểm thành cloud.las trong worker 183 ms (182 đến 234), không tác vụ dài; biên ở đầu tệp lệch 0,41 mm so với biên đúng của PLY; `pdal info` 2.9.2 đọc 2000000 điểm, EPSG 32648, PDRF 7, LAS 1.4, tỉ lệ 0,001.
- photos (1 lần, tải 7,6, mã SPEC 115 không đổi): nhập 176 ảnh 9,7 s, tác vụ dài nhất 213 ms; cuộn dải ảnh p95 16,7 ms. Chỉ là chạy thử, không có main để so.
- e2e/flycam.viewer.mjs: đổi thang màu vẽ lại 14 đến 34 ms, bật bóng 4 đến 18 ms (ngưỡng 100 ms); Z tại con trỏ bằng giá trị ô GeoTIFF; tắt WebGL2 thì mở khung 2D có lý do.

So với đợt kiểm tra (mục 1, tải 11 đến 13,5): CPU mỗi thao tác của main ở 7000 điểm 9,9 ms so với 14,9 (−34%), 14000 điểm 21,6 so với 28,6 (−25%); kịch bản ortho-audit (3 lần phóng, 16 lần cuộn, 3 lần thu nhỏ trên PNG 8k, tải khoảng 2,1) 2,21 so với 4,04 ms (−45%). Các lần main khác: tải 5 đến 12 cho 17,4 (+17%) và 24,9 (−13%); tải 3,4 đến 5,5 cho 8,1 (−46%) và 16,9 (−41%); tải 5,7 đến 10,3 cho 11,4 (−23%) và 19,5 (−32%). CPU luồng chính trên i7 dao động khoảng 2 lần theo tải (suy luận: xung nhịp i7-14700T từ 1,3 đến 5,2 GHz, chưa kiểm), nên mức lệch ≤ 20% so với đợt kiểm tra của SC-1161 chỉ đạt khi tải gần như cũ; T010 còn mở.

Chưa đo hoặc chưa đạt:
- Mọi số trên là SwiftShader; chưa đo trên GPU thật, Windows hoặc Electron (Electron chỉ chạy luồng e2e trên Linux, xem mục dưới).
- Ortho PNG 10000×9000: RSS 1,07 × main (SC chỉ yêu cầu mở, phóng, dịch được); kim tự tháp PNG giữ ảnh gốc đã giải mã trong worker.
- TIFF lát ô của bộ đo nén deflate có tổng quan như FR-1168 sẽ ghi; web hiện ghi TIFF một dải không nén nên đi đường một dải (đo lại ở 8192² trong mục dưới).
- Các dòng TIFF lát ô, PNG và 10000×9000 ở bảng trên chưa đo lại sau các sửa ở mục dưới. Đã đo lại ở mục “Đo lại khi máy rảnh (18/12/2026)”.

#### Đo lại sau review PR 80
Bộ đo đã sửa: `ortho-strip.tif` (mới) và `dsm-strip.tif` nay là 8192², một dải không nén như surface.ts ghi; kịch bản `ortho-strip` là ortho.png cạnh ortho.tif một dải, đúng như kết quả web hiện nay. Mỗi bộ dữ liệu chỉ ghi tệp cần (dưới 320 MB) rồi xóa:
```sh
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu> ortho.png ortho-strip.tif   # rồi dsm.png dsm-strip.tif
RUNS=3 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json ortho-strip ortho-png   # hoặc dsm-strip
```
Main là fa3ae14 với cùng bộ đo, "trước" là 1158021, "sau" là commit sửa review. SwiftShader, 1440×900, DPR 1, trung vị 3 trình duyệt mới. DSM "trước" chạy trên mã đã sửa Ortho nhưng chưa đọc thẳng dải; đường float giống 1158021.

| Kịch bản | Main | Trước | Sau | Tải 1 phút main / trước / sau |
|---|---|---|---|---|
| Ortho PNG + TIFF một dải 8192² | img 434 ms, giải mã xong 1102 ms; phóng p95 655 ms; tác vụ dài 641 ms; RSS 961 + 918 MiB | 4966 ms (4767, 4966, 5350); RSS 892 + 176 MiB | 1333 ms (1283, 1333, 1900); p95 cuộn 17,0 ms, kéo 16,8 ms; không tác vụ dài; RSS 893 + 183 MiB (0,57 ×) | 6,8 đến 7,2 / 3,2 đến 3,8 / 6,6 đến 6,7 |
| DSM float32 TIFF một dải 8192², lượt 1 | img 329 ms, giải mã xong 677 ms; phóng p95 417 ms; tác vụ dài 401 ms; RSS 942 + 897 MiB | 1950 ms (1950, 2150, 1600); RSS 680 + 227 MiB | 716 ms (716, 787, 633); p95 cuộn 16,9 ms, kéo 21,4 ms; không tác vụ dài; RSS 680 + 226 MiB (0,49 ×) | 4,0 đến 4,5 / 4,4 đến 6,9 / 4,0 đến 4,2 |
| DSM float32 TIFF một dải 8192², lượt 2 | img 305 ms, giải mã xong 837 ms; tác vụ dài 458 ms; RSS 942 + 897 MiB | 2416 ms (2416, 1750, 2433); RSS 691 + 194 MiB | 833 ms (833, 817, 867); p95 cuộn 17,7 ms, kéo 20,6 ms; một tác vụ 56 ms khi mở; RSS 665 + 200 MiB (0,47 ×) | 4,1 đến 4,3 / 5,8 đến 9,7 / 4,9 đến 7,4 |

- Ortho: khi có PNG, worker đọc trọn dải RGBA (256 MiB ở 8192²) rồi mới bỏ để giải mã PNG. Nay `tiff()` dừng sau phần đầu tệp nếu TIFF 8 bit cần đọc trọn và có PNG. Kiểm thử đơn vị đếm byte đã đọc: chỉ phần đầu, không chạm dải. RSS hiển thị của kịch bản này gồm cả Blob TIFF 256 MiB mà trang đo giữ; chỉ PNG là 670 MiB.
- DSM: 517 ms và 0,29 × ở bảng trên là TIFF 4096². Ở 8192², mã 1158021 cần 1,6 đến 2,4 s, không đạt 1,5 s của SC-1163. Đo trong Node trên i7: `readRasters` của geotiff mất 1466 đến 1580 ms để chép từng mẫu; dựng kim tự tháp tới mức 3 mất 495 đến 597 ms; tô màu và bóng 20 ô mất 101 đến 136 ms. Dải không nén little-endian nay được cắt thẳng thành Float32Array (222 đến 261 ms).
- Bộ đệm ô 64 MiB ở luồng chính từng bỏ cả ô đang hiện, nên ở DPR 2 không bao giờ ổn định. Đo bằng probe của review (DPR 2, canvas 2880×1728, ortho.png 8192², một lần cuộn tới tỉ lệ 0,505, khoảng 360 ô, 90 MiB), 3 lần mỗi bên. Trước: 4762 đến 7680 drawImage mỗi giây khi không thao tác (trung vị 4915), vẫn `data-busy` sau 13 s, 239 đến 371 lần xin ô. Sau: 0 lần mỗi giây, xong trước 8 s, 2 lần xin ô (64 và 336 khóa). Tải 4,6 đến 7,8 / 6,2 đến 8,0. Ô đang hiện hoặc đang vẽ lót không bị bỏ nữa, nên bộ đệm có thể vượt 64 MiB theo cỡ màn hình.
- Thử bỏ 3 worker phụ khi mở ortho-strip: 1148 ms (tải 5,9 đến 6,8) so với 1300 ms (tải 4,9 đến 5,4). Giữ nguyên vì TIFF lát ô cần chúng ngay từ đầu.
- e2e/flycam.desktop.mjs đạt trên Electron 45.7.0 linux-x64 (SHA-256 khớp SHASUMS256.txt, `--ozone-platform=headless`, GTK 3 từ môi trường riêng, `sandbox: true`, trang file://). Python của perf-desktop-env, nhân `ov-flycam-kernel-dc`. Ortho dùng `canvas.fly-raster` và chờ hết `data-busy` mà không có thông báo lỗi; module worker chạy được từ file://. Trên main fa3ae14 luồng này hỏng ở dòng 97 (`getByLabel('Thư mục ảnh')` khớp thêm nút 'Thêm thư mục ảnh…' của SPEC 115), nên dòng đó nay dùng `exact`. Chưa chạy trên Windows.
- Worker không khởi động được (chặn script) thì Bình đồ, Bề mặt và 3D báo lỗi, bỏ `data-busy`; e2e/flycam.viewer.mjs chặn tiles.worker và cloud.worker để kiểm.

#### Đo lại khi máy rảnh (18/12/2026)
T010 và T013 chưa đánh dấu vì các số trước lấy khi host bận. Đo lại trên main 6874b3f (đã gộp PR 77 đến 81) và trên main trước khung xem mới 18cf7b0 (cha thứ nhất của commit gộp PR 80, worktree tách rời có chép bộ đo của 6874b3f), chạy liền nhau từ 00:10 đến 00:19 ngày 18/12/2026. SwiftShader, 1440×900, DPR 1, Chromium 160.0.8195.19, `nice -n 10`, RUNS=3, không COUNT, trung vị 3 trình duyệt mới. Trước mỗi lần chạy, bộ đo chờ tới khi tải 1 phút ≤ 3 (bản sao cục bộ của run.mjs, chỉ đổi ngưỡng chờ 14 thành 3, không commit). Tổng thời gian chờ 100 s; mọi lần chạy bắt đầu ở tải 1,29 đến 2,96. Hai bộ dữ liệu, mỗi bộ chỉ ghi tệp cần rồi xóa:
```sh
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu> ortho.png ortho.tif ortho-strip.tif big.png   # 495 MB
RUNS=3 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json points-7k points-14k ply-2m ortho-tif ortho-png ortho-strip ortho-big ortho-audit
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu> dsm.png dsm.tif dsm-strip.tif   # 452 MB
RUNS=3 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json dsm-tif dsm-png dsm-strip
```
Kết quả thô trên i7: ~/ov/wt/flycam-remeasure-{base,main}-{A,B}.json, mỗi lần chạy giữ tải của nó.

Chế độ nhanh (10 kịch bản của `quick`, chia hai tiến trình theo bộ dữ liệu, gồm cả dựng trang, không tính thời gian chờ): 18cf7b0 3 phút 43 giây, 6874b3f 2 phút 50 giây, cả hai gồm thêm 3 lần ortho-audit và đều dưới 10 phút.

SC-1161: CPU luồng chính mỗi thao tác của main trước khung xem mới, so với đợt kiểm tra:

| Kịch bản | Đợt kiểm tra (mục 1, tải 11 đến 13,5) | 18cf7b0 lúc rảnh, trung vị (từng lần) | Lệch | Tải 1 phút từng lần | Lần main trước ở tải thấp |
|---|---|---|---|---|---|
| 3D 7000 điểm | 14,9 ms | 8,2 ms (8,3; 7,9; 8,2) | −45% | 1,36; 2,03; 1,87 | 8,1 ms ở tải 3,4 đến 5,5 (+1%) |
| 3D 14000 điểm | 28,6 ms | 14,9 ms (14,8; 14,9; 15,5) | −48% | 2,30; 2,82; 2,96 | 16,9 ms ở tải 3,4 đến 5,5 (−12%) |
| ortho-audit (PNG 8192²) | 4,04 ms | 2,17 ms (2,3; 1,9; 2,2) | −46% | 1,65; 1,60; 1,55 | 2,21 ms ở tải khoảng 2,1 (−2%) |

T010 vẫn chưa đạt, không đánh dấu. Chế độ nhanh dưới 10 phút, nhưng CPU luồng chính của cả ba kịch bản thấp hơn đợt kiểm tra 45 đến 48%, ngoài mức 20%. Ở cùng mức tải, bộ đo lặp lại được: lệch +1%, −12% và −2% so với các lần main trước ở tải thấp. Nguyên nhân khả dĩ nhất: đợt kiểm tra đo khi tải 11 đến 13,5, và trên VM này cùng một thao tác tốn CPU luồng chính ở tải khoảng 12 gấp khoảng 1,8 đến 1,9 lần ở tải khoảng 2 (suy luận như trên: xung nhịp và luồng SwiftShader dùng chung nhân, chưa kiểm). Đo lúc rảnh vì vậy không thể khớp số gốc lấy lúc bận. Muốn đóng T010, chủ spec cần chọn một trong hai: lấy số đo lúc rảnh ở trên làm số gốc mới, hoặc sửa SC-1161 để so ở cùng mức tải.

SC-1163: main trước khung xem mới (18cf7b0) và main hiện tại (6874b3f), chạy liền nhau. p95 ghi theo thứ tự nút phóng / cuộn phóng / kéo; RSS là tiến trình hiển thị + GPU khi xong thao tác.

| Kịch bản | 18cf7b0 | 6874b3f | Tải 1 phút 18cf7b0 / 6874b3f |
|---|---|---|---|
| Ortho 8192² TIFF lát ô có tổng quan | chỉ hiện PNG: img 61 ms, giải mã xong 516 ms; phóng p95 450 ms; tác vụ dài 436 ms; RSS 958 + 876 MiB | ô thấy được 150 ms (150, 167, 150); p95 31,2 / 17,0 / 17,6 ms; không tác vụ dài; RSS 409 + 180 MiB (0,32 ×) | 2,63; 2,50; 2,54 / 1,80; 1,65; 1,52 |
| DSM 8192² TIFF lát ô float32 | chỉ hiện PNG: img 50 ms, giải mã xong 394 ms; phóng p95 317 ms; tác vụ dài 303 ms; RSS 939 + 875 MiB | ô thấy được 217 ms (217, 217, 217); p95 31,5 / 16,9 / 17,6 ms; không tác vụ dài; RSS 421 + 180 MiB (0,33 ×) | 1,46; 1,35; 1,32 / 2,57; 2,65; 2,60 |
| Ortho PNG 8192² | img 62 ms, giải mã xong 522 ms; phóng p95 421 ms; tác vụ dài 407 ms; RSS 956 + 876 MiB | 700 ms (700, 700, 733); p95 32,0 / 17,1 / 17,0 ms; không tác vụ dài; RSS 672 + 189 MiB (0,47 ×) | 2,50; 2,30; 2,19 / 1,56; 1,51; 1,47 |
| DSM PNG 8192² | img 48 ms, giải mã xong 406 ms; phóng p95 335 ms; tác vụ dài 320 ms; RSS 937 + 876 MiB | 667 ms (617, 667, 683); p95 31,6 / 17,1 / 16,9 ms; không tác vụ dài; RSS 671 + 195 MiB (0,48 ×) | 1,29; 1,83; 1,86 / 2,85; 2,70; 2,57 |
| Ortho PNG + TIFF một dải 8192² | img 61 ms, giải mã xong 511 ms; phóng p95 430 ms; tác vụ dài 415 ms; RSS 958 + 876 MiB | 1117 ms (1100, 1200, 1117); p95 31,8 / 17,1 / 16,9 ms; không tác vụ dài; RSS 894 + 184 MiB (0,59 ×) | 2,01; 1,93; 1,77 / 1,91; 1,92; 1,93 |
| DSM float32 TIFF một dải 8192² | img 46 ms, giải mã xong 503 ms; phóng p95 325 ms; tác vụ dài 310 ms; RSS 943 + 875 MiB | 600 ms (600, 617, 567); p95 31,5 / 17,6 / 17,3 ms; không tác vụ dài; RSS 678 + 225 MiB (0,50 ×) | 2,19; 2,34; 2,15 / 2,68; 2,63; 2,58 |
| Ortho PNG 10000×9000 | img 80 ms, giải mã xong 729 ms; phóng p95 636 ms; tác vụ dài 621 ms; RSS 551 + 363 MiB | 966 ms (966, 967, 950); p95 32,0 / 17,1 / 17,0 ms; một tác vụ 50 ms khi mở ở lần 1, không tác vụ dài khi thao tác; RSS 828 + 186 MiB (1,11 ×) | 1,63; 1,58; 1,53 / 1,85; 1,79; 1,72 |

T013 đạt (các lần chạy 6874b3f ở tải 1,47 đến 2,85) và được đánh dấu: TIFF lát ô hiện ô thấy được sau 150 và 217 ms (ngưỡng 300 ms); chỉ PNG và TIFF một dải 600 đến 1117 ms (ngưỡng 1,5 s), không tác vụ dài ≥ 100 ms; p95 mọi thao tác ≤ 32 ms (ngưỡng 50 ms), không tác vụ dài khi thao tác; RSS 0,32 đến 0,59 × main với ảnh 8192² (ngưỡng 0,7); ảnh 10000×9000 mở, phóng và dịch được, không lỗi. So với các lần đo khi bận: Ortho TIFF lát ô 234 ms xuống 150 ms, DSM TIFF lát ô 250 và 350 ms xuống 217 ms, ortho-strip 1333 ms xuống 1117 ms, dsm-strip 716 đến 833 ms xuống 600 ms.

Còn lưu ý:
- DSM TIFF lát ô chỉ còn dư khoảng 80 ms so với ngưỡng 300 ms (trước đây 350 ms ở tải khoảng 8). Bộ đo trong repo chỉ chờ tải ≤ 14, nên khi host bận số này có thể vượt ngưỡng lại.
- Ortho 10000×9000: RSS 1,11 × main (lần trước 1,07 ×); SC-1163 chỉ yêu cầu mở, phóng, dịch được.
- Lần này không chạy COUNT nên không đếm lệnh vẽ; vẫn chỉ là SwiftShader.

### Xử lý web
Ngày 17/12/2026 trên i7, Chromium 160 headless (--disable-gpu, hardwareConcurrency 8, deviceMemory 16). main là 227c179: mã ứng dụng của main 81d6e6b cộng bộ đo T020, worktree ~/ov/wt/flycam-perf-web-compute-main (khi đo xen kẽ chép thêm e2e/flycam.bench.mjs và e2e/flycam-bench/main.ts của nhánh, chỉ bộ đo). Số 24 ảnh, tiêu cự và điểm ảnh trùng đo lại sau review PR 81 bằng mã của commit ghi đoạn này; tự lưu đo trên e0ea921, căn 40 ảnh trên 58cc30b. Kết quả thô ở ~/ov/wt/flycam-perf-web-compute-runs (abf-*, fxf-*, ov-*, id-*; ab-* là lần đo trước với bản chọn cặp chỉ theo đáy/sâu), mỗi tệp JSON giữ tải từng lần.

Lệnh, chạy trong checkout sau `. ~/ov/env.sh`, mỗi lệnh `nice -n 10 withchrome`:
- Dữ liệu: `python tools/flycam/bench_set.py DATA` (54 ảnh 4000×3000 JPEG q92 có GPS, 142 MiB), `python tools/flycam/bench_set.py DATA27 --rows 3` (27 ảnh đầu của cùng tuyến bay; 24 ảnh của nó cho main đúng số của DATA: 4851 điểm liên kết, độ phủ 0,6019) và `--rows 3 --focal35 31` (thêm FocalLengthIn35mmFilm 31 mm, tức 3582 px; cảnh dùng 3600 px, mặt đất phẳng ở 50 m, máy ảnh ở 90 đến 92,6 m).
- Chế độ nhanh: `node e2e/flycam.bench.mjs --set DATA27 --runs 1` (24 ảnh, cân bằng, tắt tự lưu), xen kẽ main và nhánh M B M B M B rồi B M B M B M, mỗi bên dựng một lần rồi `--skip-build`. Ba lần của main mất khoảng 6 phút kể cả dựng.
- Tự lưu: `--autosave --runs 1` và `--count 12 --runs 1` xen kẽ bật, tắt, tắt, bật, bật, tắt với cùng `--tmp`, từ lần thứ hai thêm `--skip-build`.
- Căn 40 ảnh: `--set DATA --count 40 --phase align --runs 1`.
- Điểm ảnh trùng: `--count 12 --runs 1 --profile '{"pairs":"all","mode":"custom"}'` (cùng cặp ghép, 4 luồng, 4 GB) trên main và trên nhánh với cách xếp cặp dựng dày cũ và dòng `fillHoles(z, w, h)` của dense.worker.ts tạm tắt rồi trả lại.
- Tiêu cự: lệnh chế độ nhanh (khai báo 3600 px) và `--ref '{"focal":0}'` trên bộ có EXIF, với browser.ts của commit này và với bản chỉ dùng tiêu cự tự tính. `report.ground` của bộ đo là trung vị DTM.
- Vi đo: `node e2e/flycam.micro.mjs`.

SC-1165 và SC-1166, 24 ảnh, hai bộ ba lần xen kẽ. Bộ 1 từ 23:26 tới 23:36, tải 1 phút từng lần: main 1,7→2,3, 3,3→3,0, 4,0→2,5; nhánh 2,3→3,3, 3,0→4,0, 2,5→5,0. Bộ 2 từ 23:36 tới 23:45: nhánh 4,7→5,7, 2,8→3,6, 2,5→3,4; main 5,7→2,8, 3,7→2,5, 3,4→2,3. Trung vị bộ 1; bộ 2:

| Chỉ số | main | nhánh | Tỉ lệ | Mục tiêu |
|---|---|---|---|---|
| Tổng thời gian | 121,2; 122,0 s | 65,4; 65,4 s | 0,539; 0,536 | ≤ 0,7 |
| Tổng CPU-s | 334,6; 336,4 | 252,0; 253,1 | 0,753; 0,752 | ≤ 0,7, chưa đạt |
| CPU-s ghép điểm | 130,7; 131,7 | 7,3; 5,4 | 0,055; 0,041 | ≤ 0,25 |
| Worker, đỉnh PSS | 4, 3397 MB | 6, 5112; 5116 MB | | 6, ≤ 5,5 GB |
| Điểm dày | 28333307 | 5546070 | 0,196 | ≤ 0,25 |
| Dựng dày | 17,4 s, 32,3 CPU-s; 17,4 s, 31,9 CPU-s | 9,4 s, 52,2 CPU-s; 9,4 s, 52,8 CPU-s | 0,540; 0,542 | ≤ 0,7 |
| Độ phủ DSM trước lấp lỗ | 0,6019: 3,273 triệu ô, 2127 m² | 0,6106: 3,417 triệu ô, 2221 m² | +0,9 điểm, diện tích +4,4% | không giảm quá 1 điểm |
| Độ phủ sau lấp lỗ | main không lấp | 0,6596 | | |
| Tác vụ dài luồng chính mỗi lần | 13,9 đến 14,2 s, dài nhất 304 đến 342 ms | 0,24 đến 0,32 s, dài nhất 82, 112, 101; 135, 126, 129 ms | | ≤ 2 s, không cái nào ≥ 200 ms |
| Hoàn tất | 9,31; 9,36 s | 0,31; 0,29 s | 0,033; 0,031 | ≤ 0,2 |
| Ortho | 6,32; 6,26 s | 3,52; 3,49 s, 13,3; 13,1 CPU-s trong worker | 0,557; 0,556 | ≤ 0,6 |
| CPU-s tìm đặc trưng | 135,5; 135,3 | 153,2; 153,6 | 1,13; 1,14 | |

Cả 12 lần: nhánh 24/24 ảnh, 4910 điểm liên kết, sai số 0,259 px, khớp tâm ảnh GPS 5,7 mm ngang và 0,75 mm đứng; main 24/24, 4851, 0,263 px, 5,7 mm và 0,67 mm.

Tổng CPU-s chưa đạt SC-1165. Số 0,698 ghi trước review đo main rồi nhánh liền nhau, main gặp tải tới 7,7 nên CPU-s của main phình; đo xen kẽ cho 0,753 và 0,752 (lần đo xen kẽ trước đó, còn chọn cặp chỉ theo đáy/sâu: 0,745 và 0,744), khớp hai lần đo lại của người review (0,716 và 0,772). Ghép điểm bớt 124 CPU-s, nhưng 6 worker trên 8 nhân của i7-14700T 35 W chạy xung thấp hơn 4 worker nên cùng việc tốn thêm: tìm đặc trưng +18 CPU-s (cùng SIFT), dựng dày +20 CPU-s (ít điểm hơn 5 lần nhưng các làn cùng kéo bộ nhớ), Ortho +6 CPU-s (giải mã trong worker). Việc này mở ở T029; kết quả T029 ở cuối mục này.

Tác vụ dài: hai lần đo lại của người review thấy 233 và 325 ms ở bước tìm đặc trưng. Hồ sơ CDP ở cuối mỗi lô cho hai phần: vòng cắt đặc trưng của ảnh đầu lô chạy khi JIT còn lạnh (sort có hàm so sánh và copyWithin từng hàng, khoảng 51 ms) và một lần MajorGC 55 đến 103 ms, trong đó khoảng 53 ms là quét bảng con trỏ mã WASM sau khi colmap-wasm 0.1.0 dừng các worker của nó. strongest() trong photos.ts cắt bằng vòng lặp thường và sort gốc của Float64Array, giữ đúng tập đặc trưng của bản cũ (kiểm thử đơn vị so với sort ổn định cũ, có điểm bằng nhau). Sau sửa, qua 12 lần của hai đợt đo xen kẽ (tải 2,3 đến 5,7), tác vụ dài nhất là 81 đến 170 ms; phần còn lại là GC mà trang không điều khiển được. Biên còn 30 ms và chưa đo ở tải cao hơn. Gộp lô lớn gấp 4 và 3 bộ giải mã Ortho đã thử, không giảm.

Độ phủ DSM: số 0,6105 trước review là độ phủ sau lấp lỗ so với main không lấp; trước lấp lỗ nhánh chỉ 0,5663, giảm 3,6 điểm (3,17 so với 3,27 triệu ô). Phép căn không đổi (cặp liên tiếp cho đúng 0,6019 của main, khớp tâm ảnh 5,7 mm cả hai, điểm dày thô 28,30 so với 28,33 triệu), nhưng điểm xếp hạng cặp dựng dày log(1 + số điểm liên kết chung) − 6 × |đáy/sâu − 0,19| phụ thuộc cách ghép: ghép theo GPS đổi số điểm liên kết nên 2 trong 30 cặp đổi sang cặp phủ kém. densePairs() trong dense.ts giữ công thức đó nhưng thay số điểm liên kết bằng phần chồng phủ của hai khung ảnh; số điểm liên kết chỉ là bằng chứng chồng phủ (≥ 8) và để phân định khi bằng nhau. Chồng phủ và đáy/sâu đều tính theo bề rộng ảnh, nên không đổi khi bình sai đổi tiêu cự lấy độ sâu. Bản đầu chỉ xếp theo |đáy/sâu − 0,19| được bộ đo nhưng làm hai fixture e2e giảm, nên không giữ. Độ phủ trước lấp lỗ (bộ đo: trung vị 6 lần đo xen kẽ, các số khác 1 lần; độ phủ không đổi giữa các lần):

| Bộ dữ liệu | main hoặc cách cũ | Chỉ theo đáy/sâu | Chồng phủ (giữ) |
|---|---|---|---|
| Bộ đo 24 ảnh, ghép theo GPS | 0,6019 (main, ghép liên tiếp); nhánh cũ 0,5663 | 0,6120 | 0,6106 |
| Bộ đo 24 ảnh, ghép liên tiếp | 0,6019 | 0,6303 | 0,6287 |
| Fixture mốc e2e, 8 ảnh, khai báo tiêu cự | 0,6575 | 0,6263 | 0,6666 |
| Fixture GPS e2e, 8 ảnh, tiêu cự tự tính 938 px (thật 720 px) | 0,5759 | 0,4450 | 0,6348 |

Trên bộ đo, ghép theo GPS và ghép liên tiếp cho 3,417 và 3,418 triệu ô có giá trị (main 3,273 triệu, +4,4%), nên DSM không còn phụ thuộc cách ghép. Kiểm thử đơn vị: ba dải 6 ảnh; đổi số điểm liên kết 900 so với 9 hoặc nhân cả tiêu cự và độ sâu với 1,9 đều không đổi tập cặp; dưới 8 điểm thì không chọn.

Điểm ảnh trùng (12 ảnh, mọi cặp, 4 luồng; đo lại từ 22:48 tới 22:51 với mã sau review, trước khi đổi sang điểm chồng phủ; phần dựng dày, DEM và Ortho không đổi sau đó; nhánh tải 1,3→2,2, main 2,2→3,6): băm điểm ảnh giải mã của ortho.png 633fb314462c, dsm.png 3cf7365d8c98, dtm.png 59b98a567f19, ô của dsm.tif e837729b211c và dtm.tif 5b1cd8a33223 trùng main; 12/12 ảnh, 6112 điểm liên kết, sai số 0,238 px, độ phủ 0,5438 cả hai. Phép so này cho thấy dựng dày, DEM và Ortho song song giữ nguyên điểm ảnh khi cùng cặp; với cách chọn cặp mới DSM và Ortho khác main có chủ đích. e2e flycam.wasm.mjs kiểm thêm ortho.tif bằng ortho.png ở mọi điểm có alpha.

Căn 40 ảnh (FR-1168, chế độ liên tiếp): main (tải 10,6→6,7) 222,5 s, 623,6 CPU-s, 316 cặp, 40/40 ảnh, 6101 điểm liên kết; nhánh 58cc30b (tải 6,7→7,5; mã căn ảnh không đổi sau đó ngoài cách cắt đặc trưng cho cùng tập điểm) 123,1 s, 356,1 CPU-s, 231 cặp (0,73 lần), 40/40 ảnh, 6452 điểm liên kết (106%).

Tiêu cự (FR-1168, 24 ảnh, đủ chuỗi, mã cuối: dòng khai báo là abf-B2 của bộ 1, hai dòng sau chạy từ 23:45 tới 23:48, tải 2,3 đến 4,7). Người review thấy đặt tiêu cự EXIF sau bình sai làm sai số chiếu lại tăng từ 0,230 lên 0,259 px. Đúng, nhưng tiêu cự tự tính không tốt hơn: với khối bay thẳng đứng trên mặt đất phẳng, bình sai đổi tiêu cự lấy độ sâu và tự tính ra 6926 px trong khi cảnh dùng 3600 px.

| Tiêu cự | Sai số | Khớp tâm ảnh GPS ngang; đứng | Trung vị DTM (đúng 50 m) | Độ phủ trước lấp lỗ | Điểm dày |
|---|---|---|---|---|---|
| Khai báo 3600 px | 0,259 px | 5,7; 0,8 mm | 49,83 m | 0,6106 | 5546070 |
| EXIF 31 mm, 3582 px | 0,259 px | 5,8; 5,1 mm | 50,04 m | 0,6108 | 5539701 |
| Chỉ tự tính, 6926 px | 0,230 px | 185; 941 mm | 13,07 m | 0,5319 | 5219899 |

Cả ba căn 24/24 ảnh với 4910 điểm liên kết. EXIF đưa mặt đất về đúng 50 m và giữ độ phủ; bỏ EXIF thì mặt đất thấp 37 m và mất 8 điểm độ phủ (2,976 so với 3,418 triệu ô). Với bản chọn cặp chỉ theo đáy/sâu, bỏ EXIF còn mất 19 điểm. Vì vậy giữ EXIF: "căn ảnh không kém" của SC-1168 đạt theo vị trí camera và cao độ, còn sai số chiếu lại cao hơn 0,03 px vì tiêu cự không được bình sai lại sau khi đặt. Đây vẫn là đường tắt: colmap-wasm 0.1.0 không nhận tiêu cự khởi tạo (`_cw_map_begin(width, height)`), nên EXIF chỉ áp cho chuyến bay có trục máy ảnh song song; calibrate() từ chối khi trục lệch quá khoảng 1,1° và khi đó giữ tiêu cự tự tính. Báo cáo nay ghi cả tiêu cự đang dùng và tiêu cự tự tính, ví dụ "Căn ảnh · tiêu cự EXIF 3582 px, tự tính 6926 px.". Đưa EXIF vào làm tiêu cự khởi tạo của bình sai là T028. Kiểm thử đơn vị: 24 mm trên 5472×3648 cho 3648 px, sai ≤ 1 px.

Tự lưu (SC-1166, 12 ảnh): nhánh e0ea921, chạy xen kẽ bật, tắt, tắt, bật, bật, tắt từ 21:04 tới 21:08, tải 1,3 đến 5,6. Bật: 28,0; 35,0; 32,1 s, trung vị 32,1 s và 131,5 CPU-s, ghi đĩa 324 MB mỗi lần. Tắt: 30,4; 34,5; 32,0 s, trung vị 32,0 s và 128,8 CPU-s, ghi 50 MB. Chậm thêm 0,3% (mục tiêu ≤ 5%); byte ghi bằng 0,20 lần main (mục tiêu ≤ 0,25). Số gốc main0 (tải 9,5 đến 12,9): bật 88,0 s, 196,0 CPU-s, 1599 MB; tắt 71,6 s, 188,2 CPU-s, 63 MB; chậm thêm 23%. So với đợt kiểm tra (B3 191,8 và B4 179,9 CPU-s) main0 lệch +2,2% và +4,6%, trong 20% (T020). Trước khi bỏ ortho.tif khỏi bản lưu hoàn tất (be76de1) cùng phép đo cho 423 MB (0,26 lần). Ba lần bật rồi ba lần tắt liền nhau cho 37,2 so với 31,1 s chỉ vì tải trôi trong lúc đo, nên phép so dùng thứ tự xen kẽ. Không đo lại main bật tự lưu trong đợt này vì mỗi lần ghi 1,6 GB lên đĩa còn khoảng 6 GB; số byte không phụ thuộc tải. Chưa đo lại tự lưu sau review; strongest() và densePairs() không đổi những gì được lưu.

Vi đo (tải 5,1 đến 5,4): ghép một cặp JavaScript so với WASM SIMD 250 so với 9,1 ms ở 1400², 728 so với 28,8 ms ở 2400², 2019 so với 63,9 ms ở 4096²; quét 1800×768, 71 mức: JavaScript 1139 ms, SIMD 1 luồng 140 ms, 4 worker 60 ms. e2e flycam.compute.mjs: nhân ghép SIMD trùng bit bản JavaScript ở 20 ca.

GeoTIFF (SC-1168): gdalinfo 3.11.4 trên tệp tiff() ghi: dsm 1038×787 Float32, Block=256x256, NoData -9999, Overviews 519x394, 260x197; ortho 2100×1500 bốn kênh, Block=256x256, Overviews 1050x750, 525x375, 263x188; rasterio đọc lại trùng mảng gốc. Cảnh báo EPSG của gdalinfo là do môi trường gis thiếu proj.db, không do tệp. e2e flycam.wasm.mjs kiểm bằng rasterio: ô 256, tổng quan tới cạnh ≤ 512, không nén, đọc thu nhỏ được. Lấp lỗ: kiểm thử đơn vị lỗ 5×5 trên mặt phẳng sai ≤ 1 cm, lỗ 30×30 và viền ngoài vẫn NoData; report.json ghi coverageBefore và coverage.

Báo cáo (FR-1168): e2e kiểm stages cộng lại bằng seconds trong 5%, focalSource và pairing hợp lệ, dòng tiêu cự của cảnh báo, RMS của bảng fit.markers bằng fit.xy, fit.cameras có một dòng mỗi ảnh đã căn và RMS bằng fit.xy khi định vị GPS. Phép so phần dư chạy trong Chromium trên lần căn thật, không phải node --test, vì georef.ts nạp module không có đuôi tệp mà node --test không đọc được.

Nguyên nhân đã sửa: dựng dày song song ban đầu tốn 2,3 lần CPU mỗi cặp vì nhân quét đi cả dải 768 hàng mỗi mức thị sai, các làn cùng kéo dữ liệu từ RAM; chia lát khoảng 2 MiB trạng thái đưa về 25,4 CPU-s ở phép so cùng cặp (trước đó 40,7). Ortho với mỗi dải tự giải mã ảnh tốn 29,8 CPU-s; bộ giải mã dùng chung rồi chia dải hàng còn 13,2 CPU-s và 3,4 s. Vòng cắt đặc trưng của cả lô trên luồng chính giữ trang 230 đến 280 ms; nay nhường sau mỗi ảnh và cắt bằng strongest().

T029 (SC-1165, tổng CPU-s), ngày 18/12/2026 trên i7, cùng cách đo xen kẽ như trên: main là 227c179 cộng e2e/flycam.bench.mjs và e2e/flycam-bench/main.ts của nhánh (~/ov/wt/flycam-cpu-main), nhánh là mã của commit ghi đoạn này. Mỗi lần: `nice -n 10 withchrome node e2e/flycam.bench.mjs --set DATA27 --tmp <thư mục của bên đó> --runs 1`, lần đầu của mỗi bên dựng, các lần sau thêm `--skip-build`; chờ tải 1 phút ≤ 4 trước mỗi lần (tổng chờ 30 s). DATA27 dựng lại bằng `python tools/flycam/bench_set.py DATA27 --rows 3`; môi trường thiếu pyproj nên phép chiếu GPS của bench_set.py đi qua rasterio.warp.transform, tọa độ EXIF lệch ở chữ số cuối: main cho 4844 điểm liên kết (trước 4851) và độ phủ trước lấp lỗ 0,6100 (trước 0,6019), nhánh 4935 (trước 4910) và 0,6132 (trước 0,6106). Hai bên đo trên cùng bộ ảnh. Host khởi động lại lúc 02:30 do hypervisor gửi lệnh tắt (qemu-ga guest-shutdown), không do phép đo; mọi lần dưới đây chạy sau đó và tải chủ yếu do chính phép đo. Kết quả thô ở ~/ov/wt/flycam-cpu-runs (f1-*, f2-*: bảng dưới; d1-* đến d4-*: so với nhánh trước T029 là 010b7e6; prof-*: hồ sơ CDP).

Bộ 1 từ 02:56 tới 03:06, tải 1 phút từng lần: main 1,9→2,0, 2,6→2,2, 3,5→2,2; nhánh 2,0→2,6, 2,2→3,5, 2,2→3,6. Bộ 2 từ 03:06 tới 03:17: nhánh 3,5→4,1, 2,1→2,6, 2,6→3,5; main 2,5→2,1, 2,6→2,6, 3,3→2,9. Trung vị bộ 1; bộ 2:

| Chỉ số | main | nhánh | Tỉ lệ | Mục tiêu |
|---|---|---|---|---|
| Tổng CPU-s | 343,2; 343,0 | 236,7; 237,3 | 0,690; 0,692 | ≤ 0,7 |
| Tổng thời gian | 129,8; 130,0 s | 67,8; 67,9 s | 0,522; 0,522 | ≤ 0,7 |
| CPU-s ghép điểm | 131,7; 131,8 | 8,4; 8,2 | 0,063; 0,062 | ≤ 0,25 |
| Worker, đỉnh PSS | 4, 3396; 3395 MB | 6, 5110; 5110 MB | | 6, ≤ 5,5 GB |
| Điểm dày | 28266627 | 5604881 | 0,198 | ≤ 0,25 |
| Dựng dày | 17,1 s, 31,6 CPU-s; 17,1 s, 32,0 CPU-s | 8,0 s, 35,7 CPU-s; 8,1 s, 35,7 CPU-s | 0,469; 0,475 | ≤ 0,7 |
| Độ phủ DSM trước lấp lỗ | 0,6100: 3,316 triệu ô | 0,6132: 3,417 triệu ô | +0,3 điểm | không giảm quá 1 điểm |
| Tác vụ dài luồng chính mỗi lần | 13,9 đến 14,0 s, dài nhất 305 đến 356 ms | 0,18 đến 0,27 s, dài nhất 99, 100, 118; 65, 78, 102 ms | | ≤ 2 s, không cái nào ≥ 200 ms |
| Hoàn tất | 9,25; 9,23 s | 0,28; 0,29 s | 0,030; 0,031 | ≤ 0,2 |
| Ortho | 6,21; 6,28 s | 2,71; 2,71 s, 10,0; 10,1 CPU-s | 0,437; 0,432 | ≤ 0,6 |
| CPU-s tìm đặc trưng | 134,2; 133,6 | 151,5; 152,2 | 1,13; 1,14 | |
| CPU-s căn ảnh | 26,7; 26,2 | 25,5; 27,5 | | |

Cả 12 lần: nhánh 24/24 ảnh, 4935 điểm liên kết, sai số 0,2815 px, khớp tâm ảnh GPS 6,0 mm ngang và 1,0 mm đứng; main 24/24, 4844, 0,2696 px, 5,3 mm và 0,75 mm. Băm của nhánh trong cả 20 lần đo (d1 đến d4, f1, f2) trùng 010b7e6: cloud.ply e1b6dfec, dsm.tif aefb260f, dtm.tif d0774921, ortho.png f67743d9, tức mọi thay đổi dưới đây giữ sản phẩm trùng bit.

Hồ sơ CDP của nhánh 010b7e6 (prof-B0, prof-B1, tải 0,8 đến 4,5) và sau bước đầu (prof-D2, tải 1,0→3,2) cho phần không phải SIFT: các làn cặp tốn thời gian ở quét WASM, nắn ảnh và Census JavaScript (10,9 s trước, khoảng 60% là Census), giải mã từng ảnh lại cho mỗi cặp, worker điều phối ở bảng voxel; Ortho ở chép ảnh qua structured clone cho từng dải và half() của tổng quan GeoTIFF. Đã đổi:
- dense.ts sharedPhotos(), dense.worker.ts, pair.worker.ts: mỗi ảnh giải mã một lần cho các làn cặp; làn giải mã gửi một bản về worker điều phối, cặp sau nhận bản sao của mình qua transfer. Làn không giữ chỗ khi đang chờ ảnh làn khác giải mã, nên không kẹt chéo. Ảnh được giữ khi còn cặp chưa phát cần nó, tối đa một phần tư RAM.
- stereo.ts rectify(): luminance một lần mỗi ảnh, min và max của ô Census tách hai lượt 5 điểm (bản JavaScript, giữ làm dự phòng); khi có WASM SIMD thì rectifyVector() trong sweep.ts chạy resample() (cùng phép tính double, cùng thứ tự, Math.round là floor cộng một từ nửa trở lên) và census() SIMD theo dải hàng có 2 hàng đệm trong tools/flycam/stereo.c. Voxels: một bản ghi 40 byte mỗi ô thay cho ba mảng, cùng băm, cùng thứ tự.
- compute.ts, sweep.ts: quét SIMD một làn đưa view của dải vào và chép mặt phẳng thẳng từ bộ nhớ module, bỏ hai lần chép mỗi lát.
- ortho.worker.ts: mỗi dải nhận bộ đệm riêng bằng transfer thay vì structured clone; vòng lặp từng ô dùng biến cục bộ. quality.ts half(): một vòng lặp cho mỗi kiểu điểm ảnh, cộng cùng thứ tự với vòng lặp chung cũ.

So với 010b7e6 xen kẽ B A A B (d4, 02:50 tới 02:56, tải 0,7→4,1, trung vị): dựng dày 52,2 → 33,9 CPU-s (0,65), Ortho 13,1 → 10,2 (0,78), căn ảnh và ghép không đổi trong nhiễu. Dựng dày theo từng bước (trung vị CPU-s): 010b7e6 52,6 đến 52,8; chia sẻ ảnh, luminance một lần và bản ghi voxel 48,2 (d1); thêm Census SIMD, bỏ chép lát và đổi Ortho 38,5 (d2); thêm resample() WASM và half() 33,9 (d4). Kiểm thử: node --test so Voxels với Map tham chiếu qua các lần bảng lớn lên, rectify() JavaScript với bản trước T029 (hai bộ trục, có viền đen và vùng phẳng), sharedPhotos() (ca kẹt chéo, bản sao, giải phóng, không còn chỗ), half() với bản chung cũ (Float32 có NoData, RGBA có điểm trong suốt, cạnh lẻ); e2e flycam.compute.mjs so rectify() WASM với JavaScript ở 36 ca và quét một làn theo lát với bản vô hướng.

Đã thử, không giữ: giữ ảnh giải mã của bước dày cho Ortho không dùng được ở chế độ cân bằng vì Ortho chiếu từ ảnh gốc 3200 px (quality.ortho 0), khác camera dày 1800 px, nên chỉ thêm 233 MB giữ qua bước DEM; quét hai mức thị sai mỗi lượt qua các mặt phẳng trùng bit ở 27 ca vi đo nhưng không nhanh hơn (47 so với 45 đến 48 ms mỗi dải 1800×256, 6 luồng), nhân quét bị giới hạn bởi tính toán chứ không bởi bộ nhớ; đọc trước ô băm của Voxels nhanh hơn 17% ở vi đo (2,4 → 2,0 s cho 28 triệu điểm), khoảng 0,5 CPU-s trong chuỗi, dưới nhiễu.

Biên còn 0,008 đến 0,010. Tìm đặc trưng là SIFT của colmap-wasm, không đổi được trong repo này: ở 6 worker tốn 151 đến 154 CPU-s, main ở 4 worker 134 (6,3 so với 5,6 CPU-s mỗi ảnh). Trong 4 lần đo d3 và d4 bắt đầu khi host vừa rảnh, cùng bước của nhánh chỉ tốn 129 đến 131 CPU-s, cả 12 worker SIFT cùng nhẹ hơn (khoảng 10,5 so với 12,5 CPU-s mỗi worker), tức phụ thuộc trạng thái xung và nguồn của host. Đo lại khi host bận hơn có thể vượt 0,7. Giảm worker SIFT xuống 4 bớt khoảng 18 CPU-s nhưng trái với "chế độ cân bằng dùng 6 worker" của SC-1165, nên không làm; việc đó do chủ spec quyết.

### Xử lý Windows: căn ảnh
Nhánh claude/flycam-perf-desktop-compute, mã ở commit 50a5159, main là origin/main cùng ngày (git archive). Bộ 27 ảnh 4000×3000 từ `bench_flight.py make DIR --count 27` (140 MB), chế độ cân bằng, chỉ căn ảnh, nhân release dựng từ cùng mã. Lệnh: `DATA=<bộ> PY=<python> OUT=<thư mục> [SRC=<tools/flycam của main>] [OMP=2] RUNS=3 tools/flycam/bench.sh <nhãn> <nhân> --mode balanced --phase align`, rồi `python tools/flycam/bench_flight.py table <OUT>/<nhãn>-*.json`. Main chạy với OMP 2 như Electron hiện tại; nhánh để flight.py tự đặt OMP bằng số luồng. Tải là tải 1 phút lúc bắt đầu từng lần.

| Kịch bản | main | nhánh | Điều kiện |
|---|---|---|---|
| Số gốc chế độ nhanh (3 lần liền) | trung vị 130,6 s (120,0, 130,6, 132,5); 27/27, 0,246 px; giải mã 7,5 s, SIFT 33,8 s (146,6 CPU-s), ghép 26,4 s, mapping và undistort 64,8 s; 3 lần mất 388 s | | tải 4,6, 7,8, 7,9 |
| Căn ảnh, 4 cặp xen kẽ, mỗi cặp bắt đầu khi tải < 8 | trung vị 116,6 s (110,5, 84,0, 122,7, 132,3); 4 luồng | trung vị 77,5 s (69,1, 97,9, 80,0, 75,1) = 0,67×; theo cặp 0,63, 1,17, 0,65, 0,57; 8 luồng, RAM trống 13240 đến 13687 MiB; 27/27, 0,2465 px (main 0,2463), điểm liên kết 30690 (main 30570) | tải main 5,3, 7,8, 7,8, 6,3; nhánh 6,7, 4,3, 7,0, 11,1 |
| Gộp cả đợt trước (main 3 lần, nhánh 2 lần, lần thứ ba bị bỏ vì đĩa < 4,5 GB) | trung vị 7 lần 116,4 s | trung vị 6 lần 86,7 s = 0,74× | tải 2,9 đến 11,1 |
| Từng bước, trung vị 4 cặp | giải mã 6,67 s (6,67 CPU-s); SIFT 35,5 s (145,7 CPU-s, đỉnh 2977 MiB); ghép 26,2 s; mapping và undistort 45,8 s | giải mã 0,68 s (3,75 CPU-s) = 0,10×; SIFT 21,0 s (133,7 CPU-s, đỉnh 5719 MiB); ghép 17,7 s; mapping và undistort 37,6 s | như trên |
| Giải mã vi mô 27 ảnh về 1800 px, 3 lần | 1 luồng, giải mã đầy đủ: trung vị 8,61 s (8,6 CPU-s); số gốc trước đó 8,10 s | 8 luồng với draft (`read_photo`): trung vị 1,72 s (khoảng 4,3 CPU-s) = 0,20×; lệch trung bình 1,046 mức xám, p99 4 | tải 11 đến 14 |
| Bộ 27 ảnh có GPS (3 tuyến 9 ảnh, cách nhau 4 m), 1 lần mỗi bên, giữ CSDL ghép | ảnh liên tiếp: 104 cặp, 41 cặp giữa tuyến; 125,8 s, 27/27, 0,2461 px, 30568 điểm liên kết | cặp GPS: 156 cặp = 1,5×, 105 cặp giữa tuyến; 123,9 s, 27/27, 0,2461 px, 34058 điểm liên kết; 7 luồng vì RAM trống còn 8635 MiB | tải 6,4 và 7,7 |

Ghi chú:
- Giải mã vi mô 1 luồng của main quy ra 54 ảnh là 16,2 đến 17,2 CPU-s ở tải 11 đến 14, lệch −7% so với các lần đo của đợt kiểm tra ở tải 13,7 đến 15,6 (khoảng 17,4) nhưng +25% so với 12,9 s ở tải 4 đến 10. Bước giải mã trong chuỗi của main (6,67 s cho 27 ảnh) quy ra 13,3 s cho 54 ảnh, +11% so với 12,0 s của đợt kiểm tra.
- Tổng CPU-s của hai bên gần bằng nhau (khoảng 320 đến 330); nhánh nhanh hơn nhờ dùng thêm nhân khi host còn nhân rảnh, nên tỉ lệ dao động theo tải của host dùng chung (cặp thứ hai 1,17×).
- pycolmap 3.13 với SequentialPairingOptions mặc định (overlap 10, quadratic_overlap bật) chỉ ghép ảnh i với i+1, 2, 4, 8, 16, …: 104 cặp cho 27 ảnh, 261 cho 54. Số cặp GPS có cận dưới n × 10 ÷ 2, nên với 27 ảnh không thể ≤ 1,2× bản liên tiếp khi giữ k = 10. Đếm bằng SpatialPairGenerator và SequentialPairGenerator trên cùng bố cục: 54 ảnh 319 so với 261 (1,22×), 108 ảnh 637 so với 629 (1,01×), 216 ảnh 1273 so với 1473 (0,86×), 432 ảnh 2545 so với 3377 (0,75×); bộ 27 ảnh cho đúng 156 như lần chạy.
- Trên bộ thử 8 ảnh, COLMAP căn 7/8 với 8 luồng và 8/8 với 1, 2, 4 luồng, ở cả main; kiểm thử so sánh EXIF và GPS dùng hồ sơ tùy chỉnh 2 luồng.
- Chưa đo trên Windows và Electron thật, chưa đo đường CUDA và OpenCL (vẫn ghép liên tiếp).
- Chưa đo OMP 2 so với OMP 8 trên nhánh. flight.py đặt OMP_NUM_THREADS bằng số luồng trước khi nạp pycolmap, nên hai lượt `OMP=2` và `OMP=8` của bench.sh đều chạy OMP 8 (log ghi luồng [8, 8]). Bốn lần đó (63,0, 69,0, 71,0, 81,5 s, tải 5,3 đến 8,1) chỉ cho thấy độ dao động giữa các lần chạy cùng cấu hình.
- fit.markers (sửa sau rà soát PR 79): Python chạy lại phép chọn tia của gcp::triangulate (cặp tia, ngưỡng 3 px, tinh chỉnh theo pixel). Bộ thử 8 ảnh, dời một điểm bấm của điểm kiểm M5 và mốc khống chế M1 thêm 40 px: trước khi sửa, báo cáo ghi M5 lệch 1,986 m và M1 lệch 1,380 m với 8 tia trong khi nhân bỏ tia đó và cho M5 lệch 0,0002 m; sau khi sửa, cả hai còn 7 tia, lệch ≤ 0,0003 m, M5 khớp phần dư của nhân tới 1,3e-10 m. locate() trên 7 mốc 8 tia từ 0,005 s lên 0,019 s (3 lần xen kẽ trước và sau, mỗi lần trung vị 3 lượt, tải 10,7); một mốc 64 tia tổng hợp mất 98 ms (2016 cặp tia).

### Xử lý Windows: sản phẩm và nhân
Nhánh claude/flycam-perf-parity-desktop: T040 f24cd6b, T041 b81e138, T042 ee2736a. Mã main là bản `git archive origin/main` 81d6e6b (tools/flycam như b4d4e88). Cả hai dùng nhân release dựng từ OpenVietGis 277af6fb: main ở ~/ov/wt/perf-desktop-kernel/bin/release, nhánh ở ~/ov/wt/flycam-perf-parity-desktop-kernel/bin/{t040,t041} (`cargo build --release --locked`). Môi trường ~/ov/wt/perf-desktop-env, OPENBLAS_NUM_THREADS=1, OMP_NUM_THREADS=2, `nice -n 10`. Main và nhánh chạy xen kẽ, mỗi bên 3 lần; trong ngoặc là từng lần; tải là tải 1 phút lúc bắt đầu từng lần.

| Kịch bản | main | nhánh | Tải |
|---|---|---|---|
| Nhân mỗi ô 1024×571, 16 camera 960×720, 536380 đỉnh (tilecheck.py, ô đầu của lần chạy 27 ảnh) | debug 2,00 s (2,08, 2,00, 1,78); release 0,40 s (0,40, 0,38, 0,44) | T040 (Renderer và lưới): 0,285 s với 2 luồng, 0,226 s với 8 luồng. Nhân cuối không OBJ: 0,255 s (2 luồng), 0,189 s (8 luồng). ortho.rgba và ground.bin trùng byte với main | 7,11; 7,25; nhánh 6,73 đến 6,35 |
| Ghi OBJ của ô trên (79405402 byte) | np.savetxt 2,77 s (2,73, 2,77, 2,94) | nhân ghi 0,38 s với 2 luồng (0,37, 0,43, 0,38), 0,43 s với 8 luồng, gồm 0,06 s chép văn bản; văn bản trùng byte | như trên |
| Chiều sâu 39 cặp, chạy lại sản phẩm chế độ tiết kiệm trên một kết quả căn ảnh chung (prodcheck.py), mã T041 | 6,59 s (6,59, 8,09, 5,83) | 3,10 s (4,01, 2,94, 3,10), nhanh 2,1× | main 4,43, 5,93, 6,25; nhánh 5,20, 6,33, 5,59 |
| Cùng kịch bản, mã T042 | chiều sâu 6,59 s (6,59, 6,13, 8,11); bề mặt 4,12 s; tổng 12,19 s (11,72, 12,19, 14,15) | chiều sâu 4,06 s (2,91, 4,63, 4,06), nhanh 1,62×; bề mặt gồm lấp lỗ, COG, ảnh xem trước 3,51 s; tổng 9,62 s (7,07, 10,35, 9,62) | main 2,83, 2,93, 4,02; nhánh 2,93, 3,10, 4,61 |
| Bộ đệm chiều sâu 39 cặp | 524144286 byte, 13,4 MB mỗi cặp | 291210354 byte, 7,47 MB mỗi cặp, 0,556× | |
| Đỉnh RSS khi chạy lại sản phẩm | 261 đến 295 MiB | 327 đến 387 MiB | |
| Chuỗi đầy đủ chế độ tiết kiệm, 27 ảnh 4000×3000, bộ đệm mới, đầu ra ortho, dsm, dtm, mesh (bench_flight.py --mode low) | 94,01 s (94,01, 93,08, 98,18); căn ảnh 79,9 s; sản phẩm 15,33 s (stereo 9,27, lập chỉ mục 1,68, ô 4,56) | 82,42 s (89,79, 76,74, 82,42), 0,877× main; căn ảnh 73,7 s; sản phẩm 8,54 s (stereo 3,62, lập chỉ mục 1,45, ô 3,35), 0,557× | main 3,52, 8,76, 7,46; nhánh 7,55, 9,32, 11,66 |
| Bộ đệm của chuỗi đầy đủ | 624,7 MB | 391,7 MB | |

Đối chiếu sản phẩm (cmpout.py trên lần chạy sản phẩm thứ nhất):
- DSM của T041 so với main: trung vị lệch 0, trung bình 1,3 µm, p99 3,8 µm; 4 trong 137878 ô lệch quá 1 mm (lớn nhất 30,6 mm) vì điểm cách mép ô vài µm đổi ô khi lưu float32. DTM: 2 trong 130778 ô quá 1 mm. Ortho khác 57 điểm ảnh do DEM khác; gốc lưới lệch 2,8e-7 m. Mã main chạy hai lần cho kết quả trùng nhau.
- Review PR 78: khối float32 của T041 từng nằm ở `{a}-{b}.npz` với biên nhận hợp lệ như bản cũ. Main chạy sau nhánh trên cùng bộ đệm đã đọc xyz tương đối như tọa độ tuyệt đối: lưới 273×222 thay cho 318×267, vẫn báo hoàn tất. Nay nhánh ghi `{a}-{b}.f32.npz` và `{a}-{b}.f32.sha256`, không đọc khối float64 cũ. Kiểm lại bằng fixture.py trên một bộ đệm chung, cả hai thứ tự (xcache.sh, tải 12,2 và 12,5): bên chạy sau dùng lại mô hình căn ảnh và tự dựng chiều sâu, thư mục depth có 12 khối mỗi loại. Hai bên cùng lưới 317×266, gốc lệch dưới 1 µm, độ phủ lệch dưới 0,0002, số mặt 126924 và 126920 (nhánh trước), 126911 và 126943 (main trước). DSM có 5 và 3 trong khoảng 65000 ô lệch quá 1 mm, lớn nhất 5,7 m; chưa tách riêng ô này, giả định cùng nguyên nhân float32 ở trên. Lần chạy đầu sau khi nâng cấp phải dựng lại chiều sâu; khối của bản cũ ở lại trong bộ đệm cho tới khi người dùng dọn.
- T042, gdalinfo (GDAL 3.10.3) trên ortho.tif, dsm.tif, dtm.tif: LAYOUT=COG, COMPRESSION=DEFLATE, khối 256×256, tổng quan 266×143 và 133×71; DSM và DTM có NoData Value=-9999 và không còn NaN. Main ghi NoData nan, không có tổng quan. Độ phủ trước và sau lấp: DSM 0,9031 lên 0,9056 (thêm 386 ô), DTM 0,8566 lên 0,8991 (thêm 6501 ô). Tệp lớn hơn vì có tổng quan: dsm.tif 215 lên 341 KB, ortho.tif 422 lên 554 KB.
- Lấp lỗ bằng rasterio fillnodata với 20 lần làm trơn: trên mặt phẳng nghiêng, lỗ 5×5 sai 0,1 mm (không làm trơn 13,6 mm), lỗ 9×9 sai 1,25 mm; lỗ 30×30 và dải mép giữ -9999 (test_products.HoleFill). Lưới 4000² mất 0,32 s.

Kết luận:
- Đạt: nhân mỗi ô ≤ 0,3 s với ortho trùng byte (T040); stereo ≥ 1,4× (39 cặp); OBJ ≤ 0,5 s cùng văn bản (đo trên ô 536380 đỉnh; ô 768² khoảng 591000 đỉnh, ước tính 0,42 đến 0,47 s); bộ đệm ≤ 0,6×; COG, NoData -9999, lấp lỗ, độ phủ trong báo cáo (T042); test_flight qua.
- Chưa đạt: chuỗi đầy đủ 0,877× main, chưa tới 0,75×, vì căn ảnh chiếm khoảng 80 trong 94 s và nằm ngoài cụm này (T031, T032). DSM có 4 ô lệch quá 1 mm như trên. Vì vậy T041 chưa đánh dấu. Cả hai mục đã xử lý và đo lại ở tiểu mục dưới.
- Chưa kiểm: bản dựng chéo Windows với LTO (không dựng được trên i7), luồng OpenCV trên Windows (Concurrency runtime thay cho pthreads), gdalinfo trên bản đóng gói Windows thật, ảnh drone thật.
- Script đo nằm ngoài repo trên i7: ~/ov/wt/flycam-perf-parity-desktop-{tilecheck.py, prodcheck.py, prodrun.sh, fullrun.sh, cmpout.py, gate.sh, xcache.sh, xcache.py}.

#### Ô DSM trùng main và đo lại chuỗi đầy đủ (T041, 18/12/2026)
Nhánh claude/flycam-perf-chain trên main 010b7e6 (đã gộp PR 77 đến 83). "Main" vẫn là bản `git archive` 81d6e6b với nhân ~/ov/wt/perf-desktop-kernel/bin/release; "010b7e6" là main hiện tại chưa sửa; nhánh và 010b7e6 dùng nhân ~/ov/wt/flycam-perf-parity-desktop-kernel/bin/t041 (src/main.rs không đổi từ b81e138, không dựng lại). Môi trường và biến như trên, `nice -n 10`, chờ tải 1 phút ≤ 4 trước mỗi lần (tải ghi lúc bắt đầu). Bộ 27 ảnh dựng lại bằng `bench_flight.py make DIR --count 27 --width 4000` (146043833 byte).

Nguyên nhân 4 ô DSM và 2 ô DTM: khối `.f32` lưu xyz − tâm camera trong hệ mô hình; làm tròn float32 dời điểm tới khoảng 2 µm nên điểm sát mép ô sang ô bên. Sửa: stereo() trả nguyên mảng float32 của cv2.reprojectImageTo3D (hệ camera đã nắn, OpenCV trả float32 với thị sai float32) cùng ma trận quay float64 r1·ra; khối lưu xyz, rgb, rotation, origin; depth() tính `xyz.astype(float) @ rotation + origin`, đúng biểu thức main dùng trước khi ghi bộ đệm, nên điểm float64 trùng bit và vẫn 15 byte mỗi điểm. Nghĩa của xyz đổi nên khối mới tên `{a}-{b}.r32.npz` và `{a}-{b}.r32.sha256`: 010b7e6 đọc `.f32.npz` là độ lệch trong hệ mô hình, bản cũ hơn đọc `{a}-{b}.npz` là tọa độ tuyệt đối, và không bản nào gặp khối `.r32`; nhánh không đọc hai loại cũ, lần chạy đầu sau nâng cấp dựng lại chiều sâu. Kiểm thử test_products.DepthBlocks: 20000 điểm, depth() trùng bit với điểm float64; điểm cách mép ô 1 µm ở đúng ô, còn cách lưu `.f32` đẩy 7213 trong 40000 tọa độ sang ô bên; khối `.npz` và `.f32.npz` cũ giữ nguyên byte và không được đọc.

| Kịch bản | main | nhánh | Tải |
|---|---|---|---|
| Sản phẩm chế độ tiết kiệm trên một kết quả căn ảnh của main (flycam-chain-prodcheck.py; khóa bộ đệm của hai bản khác nhau nên nhánh dùng bản sao thư mục aligned và model.json), so bằng cmpout.py | main-1 và main-2 trùng hoàn toàn | DSM 137635 ô chung, lệch lớn nhất 3,8 µm, 0 ô quá 1 mm (trước 4 ô, lớn nhất 30,6 mm); DTM 130556 ô chung, lớn nhất 3,8 µm, 0 ô quá 1 mm (trước 2); ortho trùng byte; OBJ 2 trong 548066 dòng khác ở chữ số thứ năm sau dấu phẩy; hai lần chạy nhánh cho cùng kết quả | main 0,64 và 3,48; nhánh 3,82 và 3,84 |
| Bộ đệm chiều sâu 39 cặp, cùng lần chạy trên | 524142585 byte | 291221889 byte, 0,556× | |
| Ghi OBJ ô 768×768, 16 camera 1300×975, 542983 đỉnh (main chế độ tùy chỉnh 1300, 8, 6, 768 với `--keep-tile`, flycam-chain-tilecheck.py) | np.savetxt 2,375 s (2,381, 2,375, 2,332) | nhân ghi 0,412 s với 2 luồng (0,404, 0,412, 0,530), 0,479 s với 8 luồng (0,479, 0,507, 0,443); văn bản, ortho.rgba và ground.bin trùng byte | 3,71; 3,59; 3,87 |
| Chuỗi đầy đủ chế độ tiết kiệm, bench_flight.py --mode low, đầu ra ortho, dsm, dtm, mesh, 3 vòng xen kẽ main, 010b7e6, nhánh | 70,61 s (71,50, 65,75, 70,61); 2 luồng; căn ảnh 56,5 s (giải mã 3,61, đặc trưng 23,85, ghép 9,56, mapping và undistort 19,46); sản phẩm 11,8 s (stereo 6,63, lập chỉ mục 1,25, ô 3,91); bộ đệm 624,6 MB | 010b7e6: 39,00 s (45,93, 39,00, 32,20), 0,552×. Nhánh: 34,66 s (34,25, 36,07, 34,66), 0,491×; 8 luồng, RAM trống 11123 đến 12245 MiB; căn ảnh 28,4 s (giải mã 0,31, đặc trưng 8,23, ghép 5,76, mapping và undistort 14,09); sản phẩm 5,82 s (stereo 2,23, nhanh 2,97× bản tuần tự; lập chỉ mục 1,13; ô 2,46); bộ đệm 392,2 MB; 27/27, 0,158 px (main 0,158), điểm liên kết 18346 đến 18356 (main 17965 đến 17981) | main 3,12, 3,23, 3,37; 010b7e6 3,45, 3,49, 3,59; nhánh 3,52, 3,39, 3,83 |

Ghi chú:
- 73,7 s căn ảnh của lần đo 82,4 s nằm ở đặc trưng, ghép và mapping chạy 2 luồng: nhánh parity-desktop chưa có T030 (luồng theo RAM trống, giải mã song song với draft). Sau khi gộp, chế độ tiết kiệm chọn 8 luồng: đặc trưng 6,7 nhân, ghép 4,4 nhân, mapping và undistort 2,6 nhân. Không đổi thêm căn ảnh, số đặc trưng hay cách chọn cặp; mapping và undistort nay là bước dài nhất (41% chuỗi).
- Số tuyệt đối của main thấp hơn lần trước (70,6 so với 94,0 s) vì host rảnh hơn (tải 3,1 đến 3,4 so với 3,5 đến 8,8); tỉ lệ so cùng vòng.
- 3,8 µm còn lại là một bậc float32 của cao độ: lưới của nhánh lệch 1,4e-10 m vì phép khớp mốc của nhân t041 (serde_json float_roundtrip) khác nhân của main ở chữ số thứ 12 (scale 3,309108820393317 so với 3,3091088204032633).
- test_speed.Alignment.test_bad_click_is_dropped_like_the_kernel lúc qua lúc lỗi "GCP NoConsensus" ở cả 010b7e6 (1 trong 2 lần) và nhánh (1 trong 2 lần chạy riêng, 1 lần trong bộ đầy đủ); ca này thuộc phần căn ảnh, không qua products.py.
- Script đo ngoài repo trên i7: ~/ov/wt/flycam-chain-{run.sh, dsm.sh, tile.sh, prodcheck.py, cmpout.py, tilecheck.py}; kết quả thô ~/ov/wt/flycam-chain-data/{runs, prod, tile768.json, tile768-check.json}.

### Khung Ảnh: ảnh thu nhỏ và nhập trong worker (T050)
Lệnh trên i7 (SwiftShader, 1440×900, DPR 1, Chromium 160.0.8195.19, `nice -n 10`, mỗi lượt 3 trình duyệt mới; chạy liền nhau main → nhánh → nhánh → main từ 00:23 đến 00:26 ngày 18/12/2026):
```sh
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu> photo0.jpg … photo15.jpg   # 16 JPEG 4000×3000, 37 MB, đã xóa sau khi đo
RUNS=3 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json photos
```
Main là 6874b3f trong worktree tách rời có chép cùng bộ đo; nhánh là 2d1e8b5 ở lượt 1 và 2. Trang đo nhân 16 ảnh thành 176 tệp khác SHA-256 (397 MiB) và nhập như HostedFlycam.add: main gọi inspectPhoto tuần tự, nhánh gọi inspectPhotos với 4 worker (hardwareConcurrency 8). Sau đó gắn PhotoPane trong khung 864×280 px, đúng chỗ khung Ảnh nằm dưới của bố cục Dockview mặc định (6 cột, khoảng 12 ảnh mỗi trang). Mỗi lần chạy lật 16 trang: PageDown cuộn khung đúng một trang bằng script; lần lật xong khi mọi ảnh thu nhỏ trong khung đã giải mã (img.decode()) và thêm hai khung hình, tính từ lúc bấm phím. Giải mã lấy từ sự kiện `Decode Image` của trace trong lúc lật. RSS là của tiến trình renderer từ khung đầu tới cuối các lần lật, như đợt kiểm tra (313 lên 467 MiB).

| Số đo, trung vị 3 lần | Main lượt 1 / lượt 2 | Nhánh lượt 1 / lượt 2 | SC-1169 |
|---|---|---|---|
| Lật trang | 335 ms (228, 354, 335) / 231 ms (231, 213, 296); p95 606 / 623 ms | 28,3 ms (28,3, 28,3, 28,5) / 28,5 ms (29,0, 27,9, 28,5); p95 36,1 / 41,4 ms | ≤ 50 ms: đạt |
| Phím tới khung thứ hai | 121,5 / 152,9 ms; p95 342 / 242 ms; 14 đến 16 tác vụ dài mỗi lần chạy | 24,0 / 24,5 ms; p95 32,6 / 31,0 ms; không tác vụ dài khi lật | |
| Giải mã khi lật | 263 / 255 lần, 43,6 / 46,3 ms mỗi lần (CPU 42,7 / 45,7 ms) | 165 / 164 lần, 0,037 / 0,034 ms (CPU 0,040 / 0,036 ms) | ≤ 2 ms: đạt |
| RSS renderer tăng khi lật | +677 / +744 MiB (khung đầu 654 đến 748, cuối 1331 / 1401 MiB); GPU +769 / +850 MiB | +6 / +5 MiB (khung đầu 199 đến 201, cuối 205 MiB); GPU +14 / +14 MiB | ≤ 20 MiB: đạt |
| Nhập 176 ảnh | 8503 ms (9302, 8503, 8401) / 8504 ms (8446, 8504, 8586); CPU luồng chính 1137 / 1134 ms | 3028 ms (2961, 3069, 3028) / 3151 ms (3128, 3151, 3153), 0,36 / 0,37 × main; CPU luồng chính 60 / 72 ms; worker bận 2231 / 2269 ms | ≤ 8 s với 4 worker: đạt |
| Tải 1 phút | 0,74 đến 1,76 / 3,12 đến 3,31 | 2,05 đến 2,20 / 2,13 đến 3,08 | |

Lượt 3 đo lại trên 360ee52, bản chỉ thêm kiểm tra ở đường lỗi và đường đợt cũ, chạy nhánh lúc 00:38 rồi main lúc 00:39 (tải 1,07 đến 1,20 / 1,39 đến 2,00). Nhánh: lật trang 27,8 ms (28,7, 27,8, 26,8), p95 44,7 ms (một lần 52,4 ms); giải mã 0,033 ms mỗi ảnh; RSS renderer +5 MiB; nhập 2996 ms (2937, 3025, 2996). Main: lật trang 207,6 ms (p95 579 ms); giải mã 43,6 ms; RSS renderer +693 MiB; nhập 8437 ms.

- Ảnh thu nhỏ là JPEG 128×96, chất lượng 0,8, mã hóa trên OffscreenCanvas từ đúng lần createImageBitmap(file, {resizeWidth: 128}) mà bước kiểm tra vẫn làm. 176 ảnh thu nhỏ tổng 516 KiB (2,9 KiB mỗi ảnh), bằng 0,13% của 397 MiB ảnh, nên bản tự lưu (recovery.ts lưu nguyên danh sách ảnh) chỉ lớn thêm chừng đó. project.json không đổi.
- Nhập: mỗi worker nhận một tệp một lần; kết quả xếp lại theo thứ tự tệp, bản trùng SHA-256 đánh dấu sau cùng theo thứ tự như inspectPhoto, bản trùng không bị coi là lỗi giải mã. Worker không chạy được hoặc lỗi với tệp nào thì tệp đó kiểm tra lại trên trang, nên thông báo lỗi giữ nguyên. Kiểm thử đơn vị (scripts/flycam.test.mjs) so inspectPhotos với inspectPhoto từng ảnh khi worker trả lời ngược thứ tự, khi một hay mọi worker không nạp được, khi không có worker và khi đọc tệp lỗi.
- Sửa sau rà soát PR #83: worker không nạp được script (tab mở trước khi triển khai lại nên tệp assets/photos.worker-*.js đã mất, mất mạng, tiện ích chặn) chỉ báo `error` một lần rồi im (Chromium 160), nên làn đó nay bỏ worker và kiểm tra các tệp còn lại trên trang thay vì treo ở "Kiểm tra ảnh k/N"; thumbOf cũng bỏ worker hỏng để các ảnh xếp hàng sau vẫn xong. Ô ảnh theo chỉ số nên khi ảnh ở một ô đổi sang ảnh chưa có ảnh thu nhỏ (mở dự án có bản trùng), ô xóa ảnh cũ trước khi chờ worker. Kiểm thử: scripts/flycam.test.mjs với worker giả báo lỗi một lần như trình duyệt (trước khi sửa hai ca bị hủy vì Promise treo), e2e/flycam.viewer.mjs đổi 40 ô ảnh sang 40 ảnh khác, có và không chặn photos.worker (trước khi sửa: 16 ô ngoài lề quan sát giữ ảnh cũ; khi chặn worker trang không nhập xong trong 30 s). Hai đường này không chạy trong kịch bản đo `photos` (ảnh nào cũng có ảnh thu nhỏ, worker không lỗi) nên số đo ở trên không đổi và không đo lại.
- Ảnh tự lưu từ trước T050 không có ảnh thu nhỏ: khung Ảnh xin một worker tạo lại khi ô ảnh tới gần khung nhìn, lần lượt từng ảnh, rồi giữ trên ảnh. Kịch bản `photos-old` (1 lần, tải 2,0): 16 lần lật liền nhau (khoảng 23 ms mỗi lần vì ô chưa có ảnh thì không chờ gì), worker tạo lại 9 ảnh thu nhỏ (43,5 ms mỗi lần giải mã, ngoài luồng chính), không tác vụ dài, CPU luồng chính 75 ms, RSS renderer +5 MiB. Số lật trang của kịch bản này không dùng được vì ô chưa có ảnh không có thẻ img.
- Bản đo đầu tiên bắt đầu chờ giải mã sau hai khung của phép đo trễ khung, nhánh ra 58 ms (1 lần, tải 2,0). img.decode() trả về sau ít nhất một khung kể cả khi ảnh đã sẵn, nên bộ đo nay chờ từ lúc bấm phím cho cả hai bên.
- Đợt kiểm tra đo 176 ms mỗi lần giải mã ở tải 11 đến 13 với dải ảnh cũ trước SPEC 115; nay main giải mã 43 đến 46 ms mỗi lần ở tải 1 đến 3. So sánh dùng hai bên chạy liền nhau.

Chưa đo hoặc còn thiếu:
- Ảnh drone thật (entropy cao hơn nên ảnh thu nhỏ lớn hơn và giải mã lâu hơn), GPU thật, Windows và Electron.
- Độ nét: ô lưới rộng 124 px trở lên nên ảnh 128 px bị phóng tới khoảng 1,6 lần khi khung rộng, nhiều hơn ở DPR 2; chưa xem bằng mắt.
- Mở lại dự án .ovfly trên web vẫn kiểm tra tuần tự trên trang (project.ts ngoài T050) nhưng nay giữ ảnh thu nhỏ từ lần giải mã đó; bản Windows mở lại dự án dùng liên kết file:// mà worker không đọc được nên khung Ảnh vẫn hiện ảnh gốc. Ghi thành T051.

### Mở lại dự án .ovfly: kiểm tra trong worker, ảnh thu nhỏ của bản Windows (T051)
Lệnh trên i7 như T050 (SwiftShader, 1440×900, DPR 1, Chromium 160.0.8195.19, `nice -n 10`, mỗi lần một trình duyệt mới; 18/12/2026 từ 01:53 đến 02:01):
```sh
PROJ_DATA=$GISBIN/../share/proj nice -n 10 $GISBIN/python apps/web/bench/flycam-viewer/make-data.py <dữ liệu> photo0.jpg … photo15.jpg   # 16 JPEG 4000×3000, 37 MB, đã xóa sau khi đo
RUNS=3 withchrome nice -n 10 node apps/web/bench/flycam-viewer/run.mjs <dữ liệu> out.json reopen
```
Kịch bản `reopen` (mới): cùng 176 tệp khác SHA-256 (397 MiB) như `photos`; trang đo ghi project.json phiên bản 1 có SHA-256 từng ảnh, đặt webkitRelativePath `bench.ovfly/project.json` và `bench.ovfly/images/<i>.jpg` như khi chọn thư mục dự án, rồi gọi openProject như HostedFlycam.load. Mở lại tính tới khi openProject trả về. CPU luồng chính và tác vụ trên 50 ms lấy từ trace, từ lúc gọi tới khi khung Ảnh hiện xong. Khung Ảnh (PhotoPane 864×280 px) hiện xong khi mọi ô trong khung nhìn (42 ô) đã có ảnh nạp xong, thêm hai khung hình, tính từ lúc gắn. Main là 010b7e6 trong checkout riêng có chép main.tsx và run.mjs của nhánh (main bỏ qua đối số photoWorker và kiểm tra từng ảnh trên trang); nhánh là mã của commit này. Lượt 1 và 2: main → nhánh → nhánh → main, 3 trình duyệt mỗi bên. Lượt 3: mỗi lần gọi một trình duyệt, xen kẽ main, nhánh, nhánh, main, main, nhánh.

| Số đo, trung vị 3 lần | Main lượt 1 / 2 / 3 | Nhánh lượt 1 / 2 / 3 |
|---|---|---|
| Mở lại 176 ảnh | 10793 ms (10793, 10795, 9925) / 11979 ms (10795, 15065, 11979) / 9586 ms (9586, 10927, 9532) | 2991 ms (2991, 2976, 3408) / 4395 ms (3355, 4395, 4480) / 3587 ms (3526, 5154, 3587); 0,28 / 0,37 / 0,37 × main; 4 worker |
| CPU luồng chính, mở lại và khung Ảnh | 1517 / 1774 / 1331 ms | 106 / 142 / 146 ms (0,07 / 0,08 / 0,11 × main); worker 1651 / 1975 / 1822 ms CPU |
| Tác vụ trên 50 ms | 0 hoặc 1 mỗi lần, dài nhất 84 ms | 0 hoặc 1 mỗi lần, dài nhất 73 ms |
| Khung Ảnh hiện xong sau khi mở lại | 106 / 154 / 122 ms | 142 / 186 / 168 ms |
| Ảnh thu nhỏ sau khi mở lại | 176, tổng 516 KiB | 176, tổng 516 KiB |
| Tải 1 phút lúc chạy | 3,05 đến 3,21 / 3,45 đến 4,96 / 3,34 đến 4,55 | 2,87 đến 3,11 / 2,96 đến 4,00 / 3,81 đến 4,64 |

- Bộ đo chờ tải ≤ 4 trước mỗi lần gọi run.mjs; bản dựng Vite trong chính lần gọi đẩy tải lên, nên 4 lần chạy bắt đầu ở tải 4,44 đến 4,96.
- Không có tác vụ nào từ 100 ms ở cả hai bên: main kiểm tra từng ảnh bằng các bước async ngắn, nên cái giá nằm ở thời gian và CPU luồng chính chứ không ở tác vụ dài.
- Khung Ảnh của nhánh xong chậm hơn main 32 đến 46 ms ở cả ba lượt. Hai bên đều đã có ảnh thu nhỏ từ bước kiểm tra, nên khác biệt không do giải mã ảnh gốc; chưa tách nguyên nhân (có thể do 4 worker đang đóng lúc gắn khung). Tính từ lúc mở, khung Ảnh xong sau khoảng 3,1 đến 4,6 s thay cho 9,7 đến 12,1 s.
- Thứ tự, bản trùng và lỗi: openProject gom ảnh tới ảnh thiếu đầu tiên, kiểm tra bằng inspectPhotos (2 đến 4 worker, `spawn` do HostedFlycam truyền như khi nhập), rồi báo ảnh thiếu hoặc đã đổi đầu tiên theo thứ tự như bản tuần tự. Kiểm thử đơn vị (scripts/flycam.test.mjs) so openProject qua worker giả trả lời ngược thứ tự với inspectPhoto từng ảnh (thứ tự, bản trùng, ảnh giải mã lỗi, tệp không phải JPEG), không có worker, và 6 ca ảnh thiếu, ảnh đổi và cả hai; hai ca mới hỏng trên project.ts của main. Khác bản tuần tự: bản trùng nay có ảnh thu nhỏ (worker giải mã mọi ảnh, như khi nhập ở T050); nếu một ảnh không đọc được (tệp mất giữa chừng) và một ảnh đứng trước đã đổi, lỗi báo có thể là lỗi đọc thay cho ảnh đổi.
- e2e/flycam.wasm.mjs: mỗi lần mở survey.ovfly trên web có photos.worker khởi động và ô đầu của khung Ảnh là ảnh 128 px.
- Bản Windows: khi lưu dự án liên kết, trang gửi ảnh thu nhỏ của từng ảnh (Uint8Array qua contextBridge và IPC) cùng liên kết; main.cjs ghi `<id>.ovfly/thumbs/<i>.jpg` trước project.json và bỏ ảnh thu nhỏ không phải Uint8Array hoặc lớn hơn 256 KiB thay vì làm hỏng lần lưu. Khi mở, activate đọc lại tệp thường (không theo liên kết tượng trưng) đến 256 KiB; khung Ảnh dùng thumb nên không đặt src `file://` của ảnh gốc. project.json không đổi nên khóa nguồn và kết quả cũ vẫn khớp. Ảnh thu nhỏ không nằm trong SHA-256 của project.json: tệp bị thay chỉ đổi hình của ô ảnh, không đổi ảnh đem xử lý.
- e2e/flycam.desktop.mjs đạt trên Electron 45.7.0 linux-x64 (zip khớp SHASUMS256.txt, `--ozone-platform=headless`, GTK 3 từ môi trường micromamba riêng, Python của perf-desktop-env, nhân t041; Electron và GTK đã xóa sau khi kiểm): thư mục dự án liên kết chỉ có project.json và thumbs/0.jpg đến 7.jpg, mỗi tệp dưới 32 KiB; khi mở lại, và mở lại sau khi chuyển thư mục ảnh, mọi ô của khung Ảnh là `blob:`, ô đã nạp rộng 128 px. Cùng tệp kiểm chạy trên main 010b7e6 dừng ở phép kiểm thư mục (không có thumbs); bỏ phép kiểm đó thì các ô là `file:`, 2 ô trong khung nhìn rộng 800 px, tức đã giải mã ảnh gốc của fixture.
- Số liệu thô trên i7: ~/ov/wt/flycam-reopen-runs (main-1, branch-1, branch-2, main-2 và r3-*.json của lượt 3). Script ngoài repo: ~/ov/wt/flycam-reopen-{bench.sh, bench2.sh, sum.py, desk.sh, electron-setup.sh, verify.sh}.

Chưa đo hoặc còn thiếu:
- Dự án Windows lưu trước T051 không có thumbs: khung Ảnh vẫn hiện ảnh gốc như trước, vì worker không đọc được `file://`; lưu lại cũng không tạo thumbs cho ảnh chỉ có liên kết.
- Thời gian khung Ảnh và CPU trên Electron với 176 ảnh 4000×3000 (không có bộ đo Electron; e2e chỉ có 8 ảnh 800×600), Windows thật, ảnh drone thật.
