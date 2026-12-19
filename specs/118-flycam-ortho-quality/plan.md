# Kế hoạch SPEC 118: Flycam bình đồ rõ nét, không lốm đốm

- **Ba cụm, mỗi cụm một nhánh:** **do** (bộ đo), **mau** (ảnh gốc và nội suy), **ghep** (bề mặt chiếu, che khuất, ghép ảnh).
- **Thứ tự:**
  - do và mau chạy song song: chúng không sửa chung tệp nào.
  - ghep bắt đầu sau khi mau đã gộp vào main, vì cả hai cùng sửa surface.ts và ortho.worker.ts.
  - mau gộp được ngay khi đạt SC của nó, rồi lên live trước, để người dùng có bình đồ nét hơn sớm.
- **Viết mã ngắn nhất đáp ứng FR và SC.** Không thêm thư viện.

Verification: node scripts/verify-flycam-perf.mjs

Lệnh trên của SPEC 116 dùng chung cho mọi cụm Flycam.
- **Luôn chạy:** kiểm thử đơn vị Flycam và `tsc --noEmit` của apps/web.
- **Khi đổi apps/web hoặc e2e/flycam*:** dựng flycam.html, rồi chạy các e2e local, workbench, viewer, wasm và quick.
- **Python cho e2e:** trên i7, đặt `PATH=$HOME/ov/flycam-env/bin:$PATH` (có numpy, OpenCV, Pillow, rasterio).
- **Riêng e2e flycam.ortho:** e2e này cần bộ ảnh helenenschacht và chạy nhiều phút. Nó không nằm trong lệnh verify; mỗi cụm chạy tay và ghi số vào research.md.

## Cụm và tệp
| Cụm | Task | Tệp được sửa |
|---|---|---|
| do | T010 | `tools/flycam/ortho_quality.py` (mới), `tools/flycam/test_ortho_quality.py` (mới), `e2e/flycam.ortho.mjs` (mới), research.md mục Cụm do |
| mau | T020–T021 | `apps/web/src/flycam/surface.ts`, `ortho.worker.ts`, `quality.ts`, `browser.ts`, `Settings.tsx`, `Results.tsx`, `HostedFlycam.tsx` (chỉ chỗ đọc chất lượng cũ), `viewer/RasterView.tsx` (nếu cần đọc tệp nén), `scripts/flycam.test.mjs`, `e2e/flycam.resume.mjs`, research.md mục Cụm mau |
| ghep | T030–T035 | `apps/web/src/flycam/quality.ts`, `surface.ts`, `ortho.worker.ts`, `HostedFlycam.tsx` (T032), `scripts/flycam.test.mjs`, `e2e/flycam.ortho.mjs` (xuất nhãn khối cho bộ đo, T033), `e2e/flycam.resume.mjs`, `e2e/flycam.wasm.mjs` (T032), research.md mục Cụm ghep |

- Mỗi cụm chỉ sửa dòng task của mình trong tasks.md và mục của mình trong research.md.
- Không sửa spec.md hay plan.md. Khoảng trống mới thì ghi thành task riêng.
  - Ngoại lệ: quyết định của chủ dự án ngày 19/12/2026 (SC-1182, SC-1184, FR-1183, FR-1184) được ghi vào spec.md và plan.md ở T035.

## Thiết kế gợi ý cho cụm do
- **Cách chọn ảnh mẫu:**
  - Đọc vị trí GPS trong EXIF và lấy N ảnh (mặc định 12) trải đều trên vùng bay.
  - Mỗi ảnh được thu về cỡ ô của bình đồ đang đo. Cỡ ô đọc từ GeoTIFF, còn cỡ ô của ảnh ước từ độ cao bay trong EXIF.
- **Khớp ảnh với bình đồ:**
  - ORB hoặc AKAZE của OpenCV khớp ảnh với vùng bình đồ quanh vị trí GPS, rồi lấy phép đồng dạng (homography) bằng RANSAC.
  - Không đủ điểm khớp thì bỏ cửa sổ đó và ghi lại.
- **Cửa sổ đo:** cửa sổ 256×256 ô trên vùng đã khớp.
  - *Độ nét tương đối:* phương sai Laplace của bình đồ chia cho của ảnh đã biến đổi, trên cùng cửa sổ.
  - *Cửa sổ phẳng:* độ dốc DSM nhỏ. Nếu không có DSM thì dùng cửa sổ có ít biên mạnh trong ảnh.
  - *Mảng sai màu:* trên cửa sổ phẳng, so khác biệt màu sau khi chuẩn hoá độ sáng cục bộ. Vùng liên thông ≥ 0,1 m² vượt ngưỡng là mảng sai.
  - *Bậc sáng qua đường nối:* nếu bình đồ kèm tệp nhãn ảnh thì đo bậc sáng qua đường nối; nếu không thì bỏ chỉ số này.
- **Kiểm thử đơn vị trên ảnh tổng hợp:**
  - Cùng một ảnh, dịch đi và làm mờ có chủ đích: độ nét tương đối giảm đúng chiều.
  - Cấy một mảng màu khác vào: đo được đúng diện tích.
- **e2e flycam.ortho.mjs:**
  - Dùng cách nạp ảnh qua thư mục OPFS như flycam.resume.
  - Chọn cấu hình qua Thiết lập.
  - Lưu kết quả Căn ảnh và DEM, rồi chạy lại Tạo Ortho cho từng lần đo.
  - Ghi thời gian bước Ortho, RSS đỉnh của tiến trình renderer (qua CDP) và ortho.tif.
- **Số gốc:** chạy main 85178bb ở hai cấu hình và ghi vào research.md: ô Ortho, độ nét, diện tích mảng sai, thời gian, RSS.

## Thiết kế gợi ý cho cụm mau
- **`legacy`:** bỏ cờ `legacy` và đường lấy điểm gần nhất.
  - Phần `ortho:tiles:` mới ghi kèm `algo: 2`.
  - Phần không có `algo` (hoặc khác) khiến Ortho tính lại. Có e2e cho bản tự lưu cũ.
- **Camera lấy màu:** là `cameraFor(model.camera, 0, model.originalSide)` ở cỡ gốc.
  - `originalSide` đọc như browser.ts đang làm, kể cả khi `quality.dense` là 0.
  - Ô gốc = chiều sâu trung vị / tiêu cự gốc. Chiều sâu lấy như `plan()` trong dense.worker.ts, hoặc từ lưới DEM và cao độ camera.
  - Ô Ortho = ô gốc × lựa chọn, nới theo ngân sách bộ nhớ và trần 16.000.
- **Bộ nhớ:**
  - Đo byte mỗi ô của bước Ortho: RSS đỉnh trừ RSS trước bước, chia số ô, ở hai cỡ lưới.
  - Đặt ngân sách sao cho phần ảnh đang giữ, các dải và tệp xuất không vượt khoảng một nửa `memoryMiB`.
- **Cắt ảnh theo dải:**
  - Bộ giải mã tính khung chữ nhật trong ảnh mà dải cần: chiếu góc vùng dải ở hai đầu khoảng cao độ.
  - Bộ giải mã chỉ gửi phần đó. Dải nhận kèm toạ độ gốc của phần cắt.
- **ortho.tif nén Deflate:**
  - Mỗi ô 256 nén bằng `CompressionStream('deflate')`, tức zlib, ứng với mã nén TIFF 8.
  - Thẻ 259 = 8; offset và cỡ từng ô ghi theo dữ liệu thật.
  - `readTiff` và trình xem đọc được cả mã 1 và 8.
  - DSM và DTM có thể giữ không nén.
- **Thiết lập:** nhãn "Độ phân giải Ortho" ghi cm/px theo ô gốc. Bỏ lựa chọn "Theo ảnh gốc · tối đa 3.200 px". Đọc `ortho: 0` cũ thành 1.

## Thiết kế gợi ý cho cụm ghep
- **Bề mặt chiếu:** hàm thuần trong quality.ts, có kiểm thử đơn vị.
  1. Trung vị và MAD trên cửa sổ khoảng 1 m, rồi bỏ ô lệch.
  2. Đẩy-kéo nhiều mức (push-pull) để lấp lỗ trong vùng ảnh phủ. Vùng phủ là hợp các khung chiếu `boxes` ở ô DEM.
  3. Làm mượt Gauss tách hai chiều, σ khoảng 0,3 m.
  4. Nội suy song tuyến tại tâm ô Ortho.
  - Kiểm thử: mặt phẳng nghiêng giữ nguyên tới 1 mm, một gai 2 m bị bỏ, lỗ trong vùng phủ được lấp, ngoài vùng phủ để trống.
- **Che khuất:**
  - Mỗi ảnh chiếu các ô của bề mặt (ở lưới DEM) vào một bộ đệm chiều sâu cỡ 1/8 ảnh, giữ chiều sâu nhỏ nhất.
  - Ô Ortho bị che khi chiều sâu của nó > chiều sâu đệm × 1,02 + 0,1 m.
  - Ô không ảnh nào thấy (bị che với mọi ảnh phủ nó, hoặc đáy hố của bề mặt) lấy màu ảnh phủ có điểm cao nhất, bỏ qua che khuất. Ô ngoài mọi khung ảnh để trống (chủ dự án duyệt 19/12/2026, T035).
  - Kiểm thử: hộp cao trên mặt phẳng, camera nghiêng, phía sau hộp không lấy màu từ camera đó.
- **Nhãn theo khối:**
  - Khối B×B ô, với B sao cho khoảng 30 cm.
  - Điểm của ảnh tại tâm khối = cos góc tia so với phương đứng × (1 − khoảng cách tới tâm ảnh / nửa đường chéo), bằng 0 nếu bị che hoặc ra ngoài ảnh.
  - Làm mượt nhãn vài lượt: một khối nhận nhãn phổ biến nhất trong 3×3 nếu điểm của nhãn đó ≥ 0,9 × điểm cao nhất của khối.
  - Khối không ảnh nào thấy nhận ảnh phủ có điểm cao nhất, bỏ qua che khuất, và giữ nhãn đó qua các lượt làm mượt (T035).
  - Kiểm thử: nhãn xác định, và vùng liền sau khi làm mượt.
- **Trọng số màu:**
  - Trường trọng số mỗi ảnh ở mức khối: 1 nếu đúng nhãn, 0 nếu không. Làm mờ 3×3 khối rồi nội suy song tuyến về ô.
  - Ô bị che hay ngoài ảnh với ảnh nào thì trọng số của ảnh đó về 0, rồi chuẩn hoá lại.
  - Phần lớn ô chỉ có một ảnh nên ghi thẳng. Chỉ ô ở dải chuyển mới cộng dồn. Bộ nhớ thêm ≤ 8 byte mỗi ô.
- **Chạy tiếp:**
  - Nhãn tính xong trước bước màu.
  - Ô vẫn "xong" sau camera cuối cùng chạm tới, như SPEC 116.
  - Phần ô lưu ghi phiên bản thuật toán: `algo: 3` (T030), 4 (T031), 5 (T035). Phần khác phiên bản khiến Ortho tính lại.

## Đo
- **Máy:** mọi số đo trên i7 dùng `nice -n 10` và `withchrome`.
- **Trước mỗi bước nặng:** kiểm tra `uptime`, `df -h /` và `free -g`. Không ghi dữ liệu lên đĩa khi đĩa trống dưới 4 GB.
- **Mỗi số:** là trung vị 3 lần, ghi tải 1 phút từng lần. So main 85178bb và nhánh chạy liền nhau.
- **Ghi kết quả:** số ghi vào research.md, mục của cụm, kèm đường dẫn ảnh cắt trước và sau. Ảnh cắt ≤ 200 KiB mỗi ảnh và nằm trong research.md dưới dạng mô tả; không commit ảnh lớn.
