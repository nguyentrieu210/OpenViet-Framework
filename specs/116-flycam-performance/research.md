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
Chưa đo.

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
- Chưa đạt: chuỗi đầy đủ 0,877× main, chưa tới 0,75×, vì căn ảnh chiếm khoảng 80 trong 94 s và nằm ngoài cụm này (T031, T032). DSM có 4 ô lệch quá 1 mm như trên. Vì vậy T041 chưa đánh dấu.
- Chưa kiểm: bản dựng chéo Windows với LTO (không dựng được trên i7), luồng OpenCV trên Windows (Concurrency runtime thay cho pthreads), gdalinfo trên bản đóng gói Windows thật, ảnh drone thật.
- Script đo nằm ngoài repo trên i7: ~/ov/wt/flycam-perf-parity-desktop-{tilecheck.py, prodcheck.py, prodrun.sh, fullrun.sh, cmpout.py, gate.sh, xcache.sh, xcache.py}.
