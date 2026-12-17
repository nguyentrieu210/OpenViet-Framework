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
Chưa đo.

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

Tổng CPU-s chưa đạt SC-1165. Số 0,698 ghi trước review đo main rồi nhánh liền nhau, main gặp tải tới 7,7 nên CPU-s của main phình; đo xen kẽ cho 0,753 và 0,752 (lần đo xen kẽ trước đó, còn chọn cặp chỉ theo đáy/sâu: 0,745 và 0,744), khớp hai lần đo lại của người review (0,716 và 0,772). Ghép điểm bớt 124 CPU-s, nhưng 6 worker trên 8 nhân của i7-14700T 35 W chạy xung thấp hơn 4 worker nên cùng việc tốn thêm: tìm đặc trưng +18 CPU-s (cùng SIFT), dựng dày +20 CPU-s (ít điểm hơn 5 lần nhưng các làn cùng kéo bộ nhớ), Ortho +6 CPU-s (giải mã trong worker). Việc này mở ở T029.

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

### Xử lý Windows: căn ảnh
Chưa đo.

### Xử lý Windows: sản phẩm và nhân
Chưa đo.
