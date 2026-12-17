# SPEC 116: Flycam nhanh và đủ sản phẩm chuyên nghiệp

- Người dùng phản hồi Flycam hiển thị chậm, mã chưa tối ưu và tính năng chưa bằng Agisoft Metashape. Bốn đợt đo trên i7 (research.md) chỉ ra nguyên nhân: khung 3D vẽ từng điểm bằng Canvas 2D trên luồng chính và chỉ thấy mẫu 7000 hoặc 14000 điểm; Ortho và DEM giải mã cả ảnh 64 MP khi mở và mỗi lần phóng; ảnh thu nhỏ giải mã lại ảnh gốc 12 MP; ghép điểm trên web là vòng lặp JavaScript vô hướng; web và Windows giới hạn cứng 4 luồng; Ortho và băm tệp chặn luồng chính; điểm dày không hợp nhất; nhân Rust được hướng dẫn dựng bản debug.
- Mục tiêu: xem được toàn bộ đám mây điểm và raster lớn mà giao diện vẫn mượt, rút ngắn thời gian xử lý trên web và Windows, bổ sung các sản phẩm bàn giao mà người dùng Metashape coi là tối thiểu. Mỗi con số trong SC đo bằng bộ đo trong repo, trước và sau chạy liền nhau trên cùng máy.
- Không làm xấu kết quả đo đạc: cùng ảnh và cấu hình thì số ảnh căn, sai số chiếu lại, phép khớp mốc và RMSE điểm kiểm không kém hơn. Thay đổi định dạng hoặc mật độ sản phẩm chỉ được làm khi FR nêu rõ.
- Không sửa bố cục và các tệp của SPEC 115 (HostedFlycam.tsx, desktop.tsx, Workspace.tsx, Settings.tsx, FlySpace.tsx, Chrome.tsx, Reference.tsx, flycam.css). Mã hiển thị mới nằm trong apps/web/src/flycam/viewer/ và chỉ nối vào Results.tsx qua ModelView, OrthoView, DemView, Report và ExportPane. FR-1169 cần người giữ SPEC 115 làm hoặc đồng ý.
- Không thêm thư viện dựng hình (three.js, deck.gl, potree). Dùng WebGL2, Canvas 2D, worker và gói đã có trong pnpm-lock.yaml (geotiff 3.0.5). Bản Windows không thêm gói Python ngoài requirements.txt và không thêm crate ngoài ovg-processing.

## Câu chuyện người dùng

### US1 – Xem đám mây điểm dày (P1)
Kỹ sư mở thẻ Mô hình 3D sau khi dựng điểm dày hàng triệu điểm. Bản xem trước hiện ngay, sau đó là toàn bộ đám mây hoặc mẫu lớn nhất bộ nhớ cho phép, cùng tâm chụp. Xoay và thu phóng mượt cả trên máy không có GPU rời. Trình duyệt không có WebGL2 vẫn xem được bản mẫu.

### US2 – Xem và đo Ortho, DEM cỡ lớn (P1)
Người lập bản đồ mở bình đồ 8000 đến 16000 px, cuộn để phóng, kéo để dịch mà không đứng hình. Trên DEM chọn thang màu, bật bóng địa hình, đọc cao độ tại con trỏ, đo chiều dài theo bề mặt, mặt cắt dọc và thể tích kho bãi, rồi xuất đám mây LAS.

### US3 – Xử lý trên trình duyệt nhanh, giao diện không đơ (P1)
Bộ 40 đến 300 ảnh có GPS chạy trên máy văn phòng 8 luồng. Ghép điểm, dựng dày và Ortho dùng hết nhân CPU. Trong lúc chạy vẫn cuộn, xem ảnh và bấm Dừng được. Tự lưu không làm đầy ổ đĩa.

### US4 – Xử lý trên Windows tận dụng máy (P1)
Bản Windows chọn số luồng theo số nhân và RAM thật, không tràn RAM ở chế độ cao trên máy 16 GB, chạy nhân Rust bản release và dựng dày song song.

### US5 – Sản phẩm bàn giao chuyên nghiệp (P1)
GeoTIFF lát ô có ảnh tổng quan mở nhanh trong QGIS, DEM không còn lỗ nhỏ và NoData −9999 thống nhất, báo cáo có sai số từng mốc, từng camera và thời gian từng bước, tiêu cự khởi tạo lấy từ EXIF, cặp ảnh chọn theo GPS.

### Trường hợp biên
Máy không có WebGL2 hoặc mất ngữ cảnh WebGL, hết bộ nhớ khi nạp đám mây, PLY sai đầu tệp hoặc thiếu byte, GeoTIFF một dải của dự án cũ, kết quả Windows chỉ có PNG xem trước, kết quả tương đối không có EPSG, ảnh thiếu GPS hoặc GPS sai, máy 8 GB RAM, worker lỗi giữa chừng, tự lưu bị ngắt. Mỗi trường hợp có lối dự phòng hoặc thông báo có hướng xử lý, không âm thầm đổi kết quả đo.

## Yêu cầu

FR-1161: Đo trước và sau bằng bộ đo trong repo. Ba phần đo: khung xem (`apps/web/bench/flycam-viewer`), xử lý web (`e2e/flycam.bench.mjs`) và xử lý Windows (`tools/flycam/bench_flight.py`). Mỗi phần có chế độ nhanh, chạy 3 lần bằng trình duyệt hoặc tiến trình mới, chờ tải 1 phút ≤ 14, ghi tải của từng lần, xuất JSON và bảng trung vị. Khung xem ghi khung đầu, CPU luồng chính mỗi thao tác, trễ từ thao tác tới khung, tác vụ dài, số lệnh vẽ, heap và RSS. Phần xử lý ghi thời gian thực, CPU-s, số nhân dùng, đỉnh bộ nhớ và byte ghi đĩa theo từng bước. Dữ liệu thử tổng hợp sinh lại được, mỗi bộ tối đa 600 MB và xóa sau khi đo. Lệnh Verification chọn kiểm thử theo tệp đã stage: luôn chạy kiểm thử đơn vị Flycam và kiểu TypeScript của web; thêm dựng flycam.html và các luồng Chromium khi đổi mã web; thêm bộ kiểm thử Python của tools/flycam khi đổi mã Windows.
SC-1161: Mỗi phần đo ở chế độ nhanh xong trong ≤ 10 phút trên i7, không tính thời gian chờ tải. Lần chạy đầu trên main ghi số gốc của chế độ nhanh vào research.md; kịch bản trùng với đợt đo trước lệch ≤ 20% về CPU-s hoặc CPU luồng chính. Lệnh Verification với chỉ hồ sơ spec được stage chạy kiểm thử đơn vị và kiểu, đạt trên main.

FR-1162: Thẻ Mô hình 3D vẽ điểm và tâm chụp bằng WebGL2. Tọa độ Float32 tương đối theo tâm và màu Uint8 nằm trong một bộ đệm tĩnh, một lệnh vẽ điểm có kiểm tra độ sâu, không sắp xếp trong JavaScript. Chỉ vẽ lại theo requestAnimationFrame khi có thay đổi, gom thao tác giữa hai khung, chỉ đổi kích thước canvas khi kích thước đổi. Thứ tự điểm được trộn một lần trong worker; khi đang xoay chỉ vẽ phần đầu theo ngân sách tự điều chỉnh theo thời gian khung, đứng yên thì vẽ đủ. Giữ kéo xoay, cuộn thu phóng, nhấp đúp đặt lại; thêm phím mũi tên và + −; tâm chụp có số ảnh. Khi kết quả có cloud.ply nhị phân little-endian, nạp toàn bộ trong worker theo khối và chuyển Float32Array, Uint8Array về luồng chính bằng transfer. Kiểm tra định dạng, danh sách thuộc tính, số đỉnh và độ dài byte trước khi đọc; tệp sai bị từ chối kèm lý do và vẫn xem bản mẫu. Điểm trong report.json hiện ngay làm bản xem trước. Vượt ngân sách bộ nhớ (theo navigator.deviceMemory, mặc định 5000000 điểm) thì lấy mẫu đều trong worker và ghi “Hiển thị x / y điểm”. Không có WebGL2 thì dùng khung 2D hiện tại với tối đa 14000 điểm mẫu và nêu lý do; mất ngữ cảnh WebGL thì dựng lại. PLY ASCII cũ và kết quả Windows chỉ có PNG giữ cách xem bản mẫu.
SC-1162: Bộ đo khung xem trên i7 (WebGL2 SwiftShader, 1440×900, DPR 1), mỗi lần 30 lần kéo và 20 lần cuộn:
- cloud.ply 2000000 điểm: nạp xong và vẽ khung đầu từ đám mây đầy đủ ≤ 2 s sau khi mở thẻ (gốc 1000000 điểm: 67,2 s); CPU luồng chính trung vị ≤ 8 ms mỗi thao tác (gốc 2833 ms); không tác vụ dài ≥ 100 ms trên luồng chính kể cả lúc nạp; trễ thao tác tới khung p95 ≤ 150 ms (gốc 88,9 s); ≤ 4 lệnh vẽ mỗi khung; heap JS ≤ 64 MiB (gốc 154 MiB ở 1000000 điểm).
- 7000 và 14000 điểm: khung đầu ≤ 150 ms (gốc 126 và 226 ms), trễ p95 ≤ 60 ms.
- cloud.ply 20000000 điểm (540 MB) mở được với mẫu trong ngân sách, tab không treo; ba tệp hỏng (thiếu byte, số đỉnh sai, thuộc tính lạ) bị từ chối trong kiểm thử đơn vị.
- Chromium tắt WebGL2: khung 2D mở và xoay được, có thông báo lý do.

FR-1163: Thẻ Bình đồ và Bề mặt hiển thị theo ô 256 px. Worker đọc cửa sổ và mức tổng quan của ortho.tif, dsm.tif, dtm.tif bằng geotiff, giữ bộ nhớ đệm ô có giới hạn (khoảng 64 MiB) và trả ImageBitmap; luồng chính chỉ vẽ các ô đang thấy lên canvas theo requestAnimationFrame. Tệp cũ (TIFF một dải, chỉ có PNG, kết quả Windows chỉ có PNG xem trước) được giải mã một lần trong worker thành kim tự tháp ô; luồng chính không giải mã cả ảnh. Cuộn chuột phóng quanh con trỏ từ toàn cảnh tới 8 lần pixel gốc, kéo để dịch, nút + −, phím mũi tên và + −, nhấp đúp về toàn cảnh. Ảnh lớn hơn MAX_TEXTURE_SIZE vẫn xem được. Đo dài và diện tích giữ đơn vị mét theo lưới như hiện tại.
SC-1163: Bộ đo khung xem với ortho và DSM 8192×8192:
- TIFF lát ô có tổng quan: các ô nhìn thấy hiện ≤ 300 ms sau khi mở thẻ (gốc giải mã xong sau 1463 ms). Chỉ có PNG hoặc TIFF một dải: ≤ 1,5 s và không tác vụ dài ≥ 100 ms trên luồng chính.
- 20 lần cuộn phóng và 20 lần kéo: trễ thao tác tới khung p95 ≤ 50 ms, không tác vụ dài ≥ 100 ms (gốc phóng p95 784 ms, tác vụ dài 774 ms).
- RSS tiến trình hiển thị cộng tiến trình GPU khi xem ≤ 0,7 × main (gốc 451 + 295 MiB).
- Ortho 10000×9000 mở, phóng và dịch được.

FR-1164: Thẻ Bề mặt đọc cao độ float32 từ dsm.tif hoặc dtm.tif khi có: ít nhất ba thang màu, bật tắt bóng địa hình (mặc định hướng 315°, góc cao 45°), chú giải theo khoảng cao độ, con trỏ hiện X, Y theo EPSG của kết quả và Z của ô. Công cụ đo thêm chiều dài theo bề mặt, mặt cắt dọc tuyến (biểu đồ và xuất CSV) và thể tích trong đa giác so với mặt đáy (thấp nhất trên biên, trung bình biên hoặc cao độ nhập), báo khối đào, khối đắp và diện tích. Phép tính dùng lưới gốc, bỏ ô NoData và báo số ô bị bỏ. Kết quả Windows chỉ có PNG thì ẩn các công cụ cần cao độ và nêu lý do. Khung Xuất sản phẩm cho tải cloud.las (LAS 1.4, PDRF 7, tỉ lệ 0,001 m, WKT của EPSG kết quả) chuyển từ cloud.ply trong worker theo khối; kết quả tương đối xuất LAS không có hệ tọa độ và ghi rõ.
SC-1164: Kiểm thử đơn vị trên lưới tổng hợp: chiều dài theo bề mặt của tuyến thẳng dài L trên mặt dốc s bằng L·√(1+s²) sai ≤ 0,1%; khối hộp cao h trên mặt phẳng cho thể tích sai ≤ 0,5% với cả ba kiểu mặt đáy; mặt cắt có đủ mẫu theo ô. Chromium: Z tại con trỏ bằng giá trị GeoTIFF của ô đó; đổi thang màu hoặc bật bóng chỉ vẽ lại ô đang thấy trong ≤ 100 ms. `pdal info` đọc cloud.las chuyển từ cloud.ply 2000000 điểm: cùng số điểm, biên lệch ≤ 1 mm, đúng EPSG; chuyển đổi ≤ 5 s và luồng chính không có tác vụ dài ≥ 100 ms.

FR-1165: Xử lý web dùng hết máy. Ở các chế độ có sẵn, số worker = min(navigator.hardwareConcurrency − 1, ngân sách RAM ÷ 0,8 GB, giới hạn của colmap-wasm) với ngân sách RAM = max(4 GB, navigator.deviceMemory ÷ 2); chế độ Tùy chỉnh giữ số luồng và RAM người dùng nhập; bể tính dày dùng cùng số. Ghép điểm dùng nhân WASM SIMD dựng như bộ quét mặt phẳng, kết quả trùng bit với bản JavaScript (giữ làm dự phòng khi không có SIMD). Mỗi worker nhận mô tả điểm của mỗi ảnh một lần bằng transfer, mỗi cặp chỉ gửi chỉ số; kết quả ghép lưu tạm theo lô khoảng 32 cặp với durability relaxed. Dựng dày chạy song song nhiều cặp, mỗi worker tự nắn ảnh, quét và lọc; điểm các cặp hợp nhất theo ô voxel (một điểm mỗi ô, màu trung bình) trước khi ghi cloud.ply. cloud.ply vẫn là PLY nhị phân cùng thuộc tính.
SC-1165: e2e/flycam.bench.mjs chế độ nhanh (24 ảnh 4000×3000 có GPS, cân bằng, tắt tự lưu), 3 lần, chạy liền với main trên i7:
- CPU-s bước ghép điểm ≤ 0,25 × main (gốc 40 ảnh: 281 CPU-s, 71,0 s);
- trên i7 (deviceMemory 16, 8 luồng) chế độ cân bằng dùng 6 worker (main 4), đỉnh PSS ≤ 5,5 GB;
- số điểm dày ≤ 0,25 × main, thời gian bước dựng dày ≤ 0,7 × main, độ phủ DSM không giảm quá 1 điểm phần trăm;
- tổng thời gian ≤ 0,7 × main và tổng CPU-s ≤ 0,7 × main (gốc 40 ảnh lúc host rảnh: 266,8 s, 697 CPU-s);
- e2e/flycam.compute.mjs: nhân ghép SIMD trùng bit bản JavaScript; e2e/flycam.wasm.mjs đạt (căn ảnh, mốc kiểm, DEM, Ortho, chạy tiếp, S3).

FR-1166: Luồng chính rảnh khi xử lý web và tự lưu gọn. Chiếu Ortho chạy trong bể worker theo ô; mỗi worker giữ ô của mình và duyệt ảnh theo đúng thứ tự camera để ảnh ghép trùng bản cũ, dùng OffscreenCanvas và createImageBitmap trong worker. Không băm SHA-256 trên luồng chính: cloud.ply băm dần trong worker dựng dày khi ghi khối, tệp khác băm trong worker bằng crypto.subtle khi nhỏ hơn 1 GiB. Giá trị vẫn là SHA-256 của cả tệp. Tự lưu ghi đám mây đã hợp nhất một lần thay cho từng cặp rồi cả đám mây, lưu Ortho theo ô RGBA đã xong sau mỗi N ảnh thay cho dấu chân 8 byte mỗi ô của từng ảnh, dùng durability relaxed cho phần tính lại được. Chạy tiếp sau gián đoạn vẫn cho cùng sản phẩm.
SC-1166: Cùng lần đo của SC-1165: tổng tác vụ dài trên luồng chính ≤ 2 s mỗi lần chạy và không tác vụ nào ≥ 200 ms (gốc 40 ảnh: 27,2 s, dài nhất 401 ms); bước hoàn tất ≤ 0,2 × main (gốc 17,7 s); bước Ortho ≤ 0,6 × main (gốc 11,9 s); điểm ảnh ortho giải mã trùng bản cũ. Chế độ tự lưu (12 ảnh, bật và tắt, mỗi kiểu 3 lần): byte ghi đĩa ≤ 0,25 × main (gốc 1598 MB), chậm thêm so với tắt ≤ 5% (gốc 15%). e2e/flycam.resume.mjs đạt.

FR-1167: Xử lý Windows dùng hết máy. Ở các chế độ có sẵn, số luồng = min(số nhân, ⌊(RAM trống × 0,65 − 0,2 GB) ÷ (0,69 GB × (cạnh ÷ 1800)²)⌋), tối thiểu 1, thay cho giới hạn cứng 2, 4, 8 (hệ số đo ở research.md); report.config ghi số luồng và RAM trống; Tùy chỉnh giữ số luồng và RAM người dùng nhập; OMP_NUM_THREADS và cv2 theo số này. Giải mã và thu nhỏ ảnh song song với JPEG draft theo kích thước đích, giữ thứ tự, đếm trùng, ảnh lỗi và kiểm tra cùng cỡ. Nhân Rust dựng bản release: [profile.release] trong tools/flycam/Cargo.toml, README và BUILD.txt ghi --release, đóng gói từ chối nhân lớn hơn 20 MB; Ortho dùng ortho::Renderer song song của ovg-processing. Dựng dày chạy song song các cặp (min(4, nhân ÷ 2) worker), giữ biên nhận từng cặp; mỗi ảnh nguồn đọc một lần mỗi tác vụ; ảnh camera cho ô chuẩn bị một lần mỗi tác vụ; OBJ ghi bằng định dạng véc-tơ hóa cho cùng văn bản; bộ đệm chiều sâu lưu float32 tương đối theo gốc lưới. cloud.ply giữ x, y, z float64 và 27 byte mỗi điểm.
SC-1167: tools/flycam/bench_flight.py trên i7 (8 nhân, 15 GB), 3 lần liền với main:
- bộ 27 ảnh, cân bằng, chỉ căn ảnh, RAM trống ≥ 9,5 GB lúc bắt đầu: chọn 8 luồng; trung vị ≤ 0,8 × main (gốc 54 ảnh: 289,6 s với 4 luồng, 172,2 s với 8 luồng); vẫn căn đủ ảnh, sai số chiếu lại ≤ 0,3 px; bước giải mã ≤ 0,3 × main (gốc 54 ảnh 12,9 s), lệch điểm ảnh trung bình ≤ 2 mức xám.
- Kiểm thử đơn vị: chế độ cao trên máy 16 GB còn 10 GB trống chọn ≤ 4 luồng.
- Nhân: ô 1024×571 ≤ 0,3 s (gốc bản debug 1,96 s), ortho trùng byte bản tuần tự.
- 12 cặp dựng dày nhanh ≥ 1,4 lần bản tuần tự; OBJ ô 768×768 ≤ 0,5 s (gốc 3,43 s) và trùng văn bản; bộ đệm chiều sâu mỗi cặp ≤ 0,6 × main (gốc 46,7 MB), DSM lệch ≤ 1 mm.
- Chuỗi đầy đủ chế độ tiết kiệm, bộ 27 ảnh, cả hai dùng nhân release: trung vị ≤ 0,75 × main. test_flight.py đạt.

FR-1168: Sản phẩm và báo cáo như phần mềm đo ảnh chuyên nghiệp.
- ortho.tif, dsm.tif, dtm.tif: web ghi lát ô 256×256 có ảnh tổng quan nội bộ tới cạnh ≤ 512 px; Windows ghi Cloud Optimized GeoTIFF có tổng quan. Giá trị điểm ảnh không đổi.
- DSM, DTM của Windows dùng NoData −9999 như web và README.
- Lấp lỗ DEM trên web và Windows: ô trống nằm trong vùng phủ và cách ô có giá trị ≤ 8 ô được nội suy; lỗ lớn hơn và vùng ngoài giữ NoData; báo cáo ghi độ phủ trước và sau.
- report.json thêm stages [{name, seconds}], fit.markers [{id, role, dx, dy, dz, rays}] cho mốc khống chế và điểm kiểm, fit.cameras [{index, dx, dy, dz}] khi định vị bằng GPS. Báo cáo hiện bảng và tổng. Trường cũ giữ nguyên; kết quả cũ thiếu trường mới vẫn mở.
- Khi người dùng không khai báo tiêu cự, tiêu cự khởi tạo lấy từ EXIF FocalLengthIn35mmFilm theo đường chéo ảnh: f(px) = f35 × đường chéo (px) ÷ 43,27. Báo cáo ghi nguồn tiêu cự.
- Ở chế độ ảnh liên tiếp, khi ≥ 80% ảnh có GPS, mỗi ảnh ghép với k = 10 ảnh gần nhất theo khoảng cách mặt đất và 2 ảnh kế tiếp trên web và Windows; thiếu GPS giữ cách cũ. Báo cáo ghi cách chọn cặp.
SC-1168:
- `gdalinfo` trên i7: ortho.tif, dsm.tif, dtm.tif của web có Block=256x256 và Overviews; của Windows có LAYOUT=COG; mảng điểm ảnh giải mã trùng bản cũ; DSM, DTM của Windows có nodata −9999 và không có NaN.
- Kiểm thử đơn vị lấp lỗ: lỗ 5×5 trên mặt phẳng được lấp sai ≤ 1 cm; lỗ 30×30 và viền ngoài vẫn NoData.
- report.json của web và Windows có stages với tổng lệch ≤ 5% so với seconds; markers khớp phần dư nội bộ của phép khớp; Chromium thấy các bảng trong Báo cáo.
- Kiểm thử đơn vị: FocalLengthIn35mmFilm cho tiêu cự khởi tạo sai ≤ 1 px; bộ thử có EXIF này căn ảnh không kém khi không có.
- Bộ 40 ảnh có GPS của bench web: số cặp ≤ 0,8 × bản liên tiếp (gốc 316), căn 40/40 ảnh, điểm liên kết ≥ 90% bản liên tiếp. Bộ GPS của Windows: có cặp giữa các tuyến, số cặp ≤ 1,2 × bản liên tiếp, vẫn căn đủ ảnh.

FR-1169: Ảnh thu nhỏ của khung Ảnh không giải mã lại ảnh gốc. Khi nhập, bước kiểm tra đã giải mã 128 px thì mã hóa thành Blob nhỏ (Photo.thumb) thay vì bỏ; khung Ảnh dùng thumb khi có; dự án mở lại hoặc phục hồi thiếu thumb thì tạo lại trong worker. Kiểm tra ảnh khi nhập chạy trong 2 đến 4 worker, giữ thứ tự và phát hiện trùng. Phần sửa Workspace.tsx và HostedFlycam.tsx do người giữ SPEC 115 làm hoặc đồng ý trước.
SC-1169: 176 ảnh 4000×3000: lật trang khung Ảnh ≤ 50 ms (gốc 404 đến 488 ms, p95 981 ms); mỗi ảnh thu nhỏ giải mã ≤ 2 ms (gốc 176 ms); RSS tăng khi lật trang ≤ 20 MiB (gốc 154 MiB); nhập 176 ảnh ≤ 8 s với 4 worker (gốc 17,0 s).

## Giả định và điều kiện đo
- Máy đo là i7 dùng chung (8 nhân, 15 GB, không có GPU; WebGL2 và WebGPU chạy trên SwiftShader). Số tuyệt đối dao động theo tải; SC dùng tỉ lệ so với main chạy liền nhau, trung vị 3 lần, kèm tải 1 phút từng lần. CPU-s và CPU luồng chính là chỉ số chính; thời gian khung trên SwiftShader là cận dưới bi quan.
- Ảnh tổng hợp có entropy thấp hơn ảnh drone thật. Trước khi nêu con số với người dùng phải đo lại trên một chuyến bay thật.
- Các trường mới trong report.json là tùy chọn; trình đọc cũ bỏ qua chúng.

## Để sau (P2, P3)
- P2: bình sai có mốc và ưu tiên tâm chụp (camera_opt), mô hình ống kính OPENCV trên Windows, gợi ý vị trí mốc trên ảnh (cần HostedFlycam.tsx), VN-2000 trong phép khớp trên trình duyệt, ortho_mosaic có che khuất và hòa trộn, Ortho và vân lưới ở GSD gốc, LAS và phân loại mặt đất trên Windows, đường đồng mức, báo cáo PDF, hướng camera và khung nhìn trong 3D, chọn và sửa điểm trong 3D, đọc tệp lớn của kết quả Windows qua IPC, giới hạn 4096 đặc trưng ở chế độ cân bằng (cần chuyến bay thật), một bể SIFT cho cả bộ ảnh (cần sửa colmap-wasm), PatchMatch CUDA, ETA và hàng đợi tác vụ (tệp của SPEC 115), nhiều camera trong một dự án.
- P3: colmap-wasm đa luồng với COOP/COEP, toàn bộ dựng dày trên WebGPU (cần GPU thật để đo), phát hiện bia mốc, rolling shutter, NDVI, KMZ, chia khối và xử lý phân tán.
