# Nghiên cứu SPEC 118

## 1. Phản hồi và đối chiếu mã main 85178bb

### Lượt chạy của người dùng (19/12/2026)
Báo cáo xử lý trong khung Báo cáo / Nhật ký:
- Căn ảnh: 175/176 ảnh, 7.128 điểm liên kết, 0,462 px. Không căn được ảnh số 111.
- Cấu hình: 2 luồng, 2048 MiB, 340,84 giây.
- Căn ảnh bằng trình duyệt: tìm điểm bằng WASM, ghép điểm bằng CPU.
- Hệ tọa độ EPSG:32633, theo GPS ảnh. RMSE ngang 0,82 m, đứng 0,1986 m.
- Điểm dày: 35.680.013 điểm, 233 cặp ảnh, WASM SIMD × 2.
- Cạnh ảnh: Căn ảnh 960 px, Điểm dày 960 px, Nguồn Ortho 960 px.
- DEM: 1808 × 2248, 0,066 m/px, phủ 57,5%.
- Ortho: 1808 × 2248, 0,066 m/px.

Bộ ảnh helenenschacht (OpenDroneMap):
- Autel Evo II Pro RTK, cảm biến 1", 176 ảnh 5472×3648 (20 MP), tổng khoảng 2,4 GB.
- Chụp thẳng đứng. Có GCP (Emlid Reach RS2) và dữ liệu RTK.

Ảnh bình đồ người dùng gửi cho thấy:
- ô vuông lớn, vỡ hạt khi phóng to;
- mặt đường bê tông dính nhiều mảng cỏ;
- mép đường răng cưa.

### Nguyên nhân trong mã
1. **Nguồn màu là ảnh cỡ căn ảnh.**
   - `quality.original = {dense: 0, dem: 1, ortho: 1}`.
   - Trong surface.ts:127, `cam = quality.ortho === 0 ? cameraFor(model.camera, 3200, …) : denseCam`.
   - Với `dense: 0`, browser.ts:456 cho `denseCam = cameraFor(model.camera, 0)` = camera căn ảnh (960 px ở cấu hình Tiết kiệm, `presets.low` trong project.ts:21).
   - Ô Ortho vì vậy bằng ô DEM (`requested = 1`): 0,066 m.
   - Ô gốc của ảnh 5472 px khoảng 0,066 × 960 / 5472 ≈ 0,0116 m. Bình đồ thô hơn 5,7 lần theo mỗi cạnh.
2. **Lấy màu kiểu cũ.**
   - Trong surface.ts:206, `legacy = !quality.dense && quality.ortho !== 0` đúng với mặc định.
   - Khi đó ortho.worker.ts:149-153 lấy điểm ảnh gần nhất, và ortho.worker.ts:74 không đặt `imageSmoothingQuality = 'high'` khi thu ảnh 5472 px về 960 px.
   - Chú thích ở ortho.worker.ts:73 cho biết nhánh này để "chạy tiếp lượt cũ đúng như trước". Thực tế nó áp cho mọi lượt mới dùng thiết lập mặc định.
3. **Chọn ảnh từng ô trên bề mặt nhiễu.**
   - Mỗi ô giữ ảnh có `w = min(u, W−u, v, H−v) / depth` lớn nhất (ortho.worker.ts:146-148). Ô kề nhau có thể lấy hai ảnh khác nhau.
   - Cao độ là ô DEM gần nhất `z[zAt + floor(bx / factor)]` (ortho.worker.ts:131, 138), không nội suy, không kiểm tra che khuất.
   - DEM chỉ qua trung vị 3×3 rồi `fillHoles` trong vòng 8 ô (dense.worker.ts `filter`, quality.ts `fillHoles`). DEM phủ 57,5%, phần còn lại là lỗ và ô ngoài vùng.
   - Ở mặt đường ít vân, điểm dày từ ảnh 960 px nhiễu. Cao độ sai làm điểm lấy màu trên ảnh lệch sang cỏ ven đường, và mỗi ảnh lệch một kiểu. Với cách chọn ảnh theo từng ô, kết quả là mảng cỏ lốm đốm trên mặt đường.
4. **Giới hạn bộ nhớ.**
   - Lưới Ortho bị chặn ở `memoryMiB × 1 MiB / 72` ô và 16.000 ô mỗi cạnh (surface.ts:130-136).
   - ortho.tif ghi ô 256 không nén kèm các mức thu nhỏ, trong một ArrayBuffer (quality.ts `tiff`), khoảng 5,3 byte mỗi ô.
   - Vùng bay khoảng 119 m × 148 m. Ở ô 1,16 cm là khoảng 131 triệu ô, tức khoảng 700 MB cho riêng ortho.tif không nén. Vì vậy FR-1181 thêm nén Deflate và đo lại byte mỗi ô thay cho hằng 72.

### Agisoft làm khác ở đâu (theo tài liệu Metashape, mục Build Orthomosaic)
- Bình đồ dựng trên bề mặt DEM hoặc lưới đã làm mượt, với độ phân giải mặc định bằng ô gốc của ảnh.
- Chế độ ghép mặc định "Mosaic":
  - chia vùng theo đường nối;
  - giữ chi tiết từ một ảnh trong mỗi vùng;
  - chỉ trộn phần tần số thấp gần đường nối.
- Có tùy chọn bù màu giữa các ảnh, và lấp lỗ trên bề mặt.

## 2. Cụm do
(chưa làm)

## 3. Cụm mau

### Đã đổi (T020, T021)
- **Lấy màu (FR-1182):**
  - Bỏ cờ `legacy` và nhánh lấy điểm gần nhất. Bộ giải mã luôn đặt `imageSmoothingQuality = 'high'`. Dải chiếu lấy màu bằng `sampleColor`.
  - Phần `ortho:tiles:` mới ghi `algo: 2`. Khi chạy tiếp mà có phần thiếu `algo: 2`: bỏ các phần đó, tính lại cả Ortho trên DEM đã lưu, Nhật ký ghi "Ortho tính lại theo cách mới". Phần mới đầu tiên xóa các phần cũ trong cùng giao dịch.
- **Ảnh gốc (FR-1181):**
  - Bộ giải mã dùng camera cỡ ảnh gốc (`model.originalSide`), không còn trần 3.200 px. Ảnh chỉ thu nhỏ khi ô Ortho to hơn ô gốc.
  - Ô gốc = trung vị theo ảnh của chiều sâu trung vị (khoảng 500 điểm thưa) chia tiêu cự gốc. Ghi ở `report.config.nativeGsd`. helenenschacht: 1,099 cm.
  - Ô Ortho = ô gốc × `quality.ortho`: Cao 1, Cân bằng 2, Nhanh 4. `ortho: 0` cũ đọc thành 1. Mặc định `standard.ortho = 1`. `original` (`dense: 0`, dự án cũ chưa lưu chất lượng) cũng ra ô gốc ×1.
- **Ngân sách bộ nhớ:**
  - Số ô tối đa = (memoryMiB / 2 − ảnh đang giữ) / 14 byte. Ảnh đang giữ = số bộ giải mã × 4 byte × (ảnh gốc đã giải mã + (1 + 2 × số khung) × nguồn: khung vẽ và hai lượt phần ảnh gửi dải). Số khung là tổng phần ảnh lớn nhất một ảnh gửi các dải, tính theo khung nguồn, đo khi chia dải, ít nhất 1 (T024). Nguồn bằng ảnh gốc khi ảnh đang giữ ≤ một nửa của memoryMiB / 2; quá thế thì nguồn thu nhỏ cho vừa, ô Ortho không mịn hơn điểm ảnh của nguồn, và có cảnh báo "Đã thu nhỏ ảnh lấy màu Ortho theo bộ nhớ …" (T022, `orthoBudget` trong quality.ts).
  - Trần 16.000 ô mỗi cạnh vẫn giữ.
  - Khi nới ô, cảnh báo ghi lý do và hai cỡ ô, ví dụ "Đã nới ô Ortho theo bộ nhớ 2048 MiB: 1,94 cm/px thay cho 1,1 cm/px."
- **Phần ảnh mỗi dải:** chiếu bốn góc của phần hộp ảnh nằm trong dải, ở hai đầu `dsmRange`, nới 2 px cho nội suy. Bộ giải mã gửi mỗi dải đúng phần đó (`getImageData(x, y, w, h)`), chuyển quyền bộ đệm, không chép cả ảnh cho từng dải.
- **ortho.tif:**
  - Ô 256 nén bằng `CompressionStream('deflate')` (zlib), thẻ 259 = 8, thẻ 325 ghi cỡ từng ô. Bỏ nén ra thì đúng từng byte ô SPEC 116 (unit). Các thẻ khác như SPEC 116.
  - dsm.tif và dtm.tif vẫn không nén.
  - Kết quả trước SPEC 118 (không có `nativeGsd`) dựng lại ortho.tif không nén từ ortho.png, để khớp SHA-256 đã ghi.
  - Kết quả mới dựng lại ortho.tif nén. Byte Deflate theo zlib của trình duyệt, nên khi mở lại, mã SHA-256 của tệp vừa dựng được tính lại. Khác mã đã ghi thì report.json ghi mã mới và cảnh báo "ortho.tif được dựng lại trong trình duyệt này…", để xuất rồi nhập lại thư mục vẫn khớp (T022). Mã mới chỉ được nhận khi ortho.png khớp mã đã ghi; ortho.png khác mã thì mở lại báo lỗi và cần chạy lại Tạo Ortho (T024).
  - `readTiff` đọc nén 1 và 8. Trình xem dùng geotiff, đã có bộ giải Deflate.
  - GDAL 3.10.3 (rasterio) mở tệp mới: GTiff, 4 × uint8, EPSG:32633, Deflate, khối 256, có các mức thu nhỏ, đọc cửa sổ được.
- **Thiết lập và báo cáo:**
  - "Độ phân giải Ortho" ghi Cao, Cân bằng, Nhanh kèm cm/px theo ô gốc. Bỏ lựa chọn "Theo ảnh gốc · tối đa 3.200 px".
  - Nguồn Ortho bằng cạnh ảnh gốc. Dòng Ortho ghi rộng × cao · cm/px.

### Đo byte mỗi ô Ortho
- **Cách đo:** script đo riêng, không commit.
  - Chromium headless `--disable-gpu`. Mở thư mục ảnh, tắt Tự lưu, Tùy chỉnh, Chạy tự động sản phẩm GPS, rồi Tạo Ortho nhiều lần trên cùng DEM.
  - Trước mỗi lượt Tạo Ortho, ghi `5` vào `/proc/<pid>/clear_refs` của tiến trình trang (renderer) để đặt lại VmHWM. Ghi VmRSS lúc trước, VmHWM sau lượt.
  - Phần tăng = VmHWM − VmRSS lúc trước.
- **Hai cỡ lưới,** cấu hình 8 luồng 8192 MiB, bản dựng tạm với 24 byte mỗi ô:
  - Cân bằng: 42,13 triệu ô, trước 697 MiB, đỉnh 1.534 MiB, tăng 837 MiB.
  - Cao (nới lên 1,156 cm vì 24 byte): 152,36 triệu ô, trước 993 MiB, đỉnh 3.203 MiB, tăng 2.210 MiB.
  - Độ dốc (2.210 − 837) MiB / 110,2 triệu ô = 13,06 byte mỗi ô. Phần cố định khoảng 312 MiB.
- **Chọn 14 byte mỗi ô.** Kiểm lại với 14 byte:
  - Tiết kiệm, 53,88 triệu ô: tăng 768–852 MiB. Nằm trong nửa 2048 MiB dành cho Ortho.
  - 8 luồng, 168,49 triệu ô: tăng 2.334–2.453 MiB, tức khoảng 12,8 byte mỗi ô sau phần cố định.

### SC-1181 và SC-1185 (19/12, main 85178bb và nhánh chạy liền nhau)
Điều kiện:
- i7 dùng chung với production, 8 lõi, 15 GiB. helenenschacht 176 ảnh 5472×3648 trong `/dev/shm`.
- Chromium headless `--disable-gpu` (WASM, không WebGPU). `nice -n 10`, mỗi lúc một việc nặng (`flock`).
- Tùy chỉnh, cạnh ảnh 960 px, chất lượng mặc định (`standard`: điểm dày 1800, DEM 1, Ortho mặc định của từng bản), Tự lưu tắt, sản phẩm GPS.
- Tiết kiệm = 2 luồng, 2048 MiB. 8 luồng = 8 luồng, 8192 MiB; trang chạy 6 luồng (giới hạn `defaultWorkers` trên máy 8 lõi), 2 bộ giải mã, 4 dải.
- Thời gian là bước ortho trong report.json của các lượt Tạo Ortho sau Chạy tự động. Trung vị 3 lần, kèm tải 1 phút lúc bắt đầu lượt.
- Lượt đo 8 luồng có tiến trình python của cụm do chạy song song (`nice -n 19`), nên tải cao hơn.

| Cấu hình | Bản | Nguồn Ortho | Ô Ortho | Lưới (ô) | Ortho, giây (3 lần) | Tải 1 phút | Đỉnh RSS bước Ortho |
|---|---|---|---|---|---|---|---|
| Tiết kiệm | main | 3.200 px | 2,61 cm/px, giảm theo bộ nhớ | 5047 × 5911 (29,8 triệu) | **40,6** (38,3 / 40,6 / 42,8) | 2,69 / 2,26 / 2,52 | 1.262 MiB |
| Tiết kiệm | nhánh | 5.472 px | **1,94 cm/px**, nới theo bộ nhớ từ 1,10 | 6783 × 7944 (53,9 triệu) | **57,0** (55,8 / 57,0 / 59,6) | 3,07 / 2,72 / 4,10 | **1.597 MiB** (1.439 / 1.597 / 1.597) |
| 8 luồng | main | 3.200 px | 2,06 cm/px, trần 48 triệu ô | 6402 × 7498 (48,0 triệu) | **32,8** (32,7 / 32,8 / 33,0) | 5,00 / 6,11 / 5,49 | 1.925 MiB |
| 8 luồng | nhánh | 5.472 px | **1,10 cm/px**, đúng ô gốc | 11995 × 14047 (168,5 triệu) | **89,9** (90,4 / 89,8 / 89,9) | 6,20 / 3,49 / 2,76 | 3.541 MiB |

- **SC-1181:** đạt. 8 luồng 1,10 ≤ 1,5 cm/px; Tiết kiệm 1,94 ≤ 2,5 cm/px; Nguồn Ortho 5.472 px; không lỗi bộ nhớ.
- **SC-1185:** đạt. 8 luồng 1,5 phút ≤ 6 phút; Tiết kiệm 1,0 phút ≤ 15 phút.
- **RSS đỉnh ≤ 2,5 GiB ở Tiết kiệm:** đạt cho bước Ortho (khoảng 1,6 GiB), chưa đạt cho cả lượt Chạy tự động: đỉnh khoảng 4,0 GiB ở Dựng điểm dày trên cả main và nhánh. Phần này để T023.
  - Lượt Tạo Ortho: nhánh 1.597 MiB (VmHWM).
  - Bước Tạo Ortho trong Chạy tự động (VmRSS lấy mẫu mỗi giây, một lượt thêm mỗi bản): nhánh 1.413 MiB, main 938 MiB.
  - Cả lượt Chạy tự động thì đỉnh nằm ở Dựng điểm dày: main 3.990 MiB, nhánh 3.981 MiB (VmHWM cả lượt: main 4.044, nhánh 4.023 MiB). Cụm mau không đổi bước này. Điểm dày 1800 px ở 2048 MiB đã vượt 2,5 GiB trên main.
- **Chạy tự động:**
  - Tiết kiệm: main 387 s (Ortho 40,2 s), nhánh 397 s (Ortho 55,3 s).
  - 8 luồng: main 249 s (Ortho 32,1 s, tải 3,65), nhánh 314 s (Ortho 108,2 s, tải 5,45). Đỉnh RSS theo bước: Dựng điểm dày main 4.813, nhánh 4.745 MiB; Tạo Ortho main 1.453, nhánh 3.152 MiB.
- **ortho.tif:**
  - Nhánh 8 luồng 321,7 MB cho 168,5 triệu ô (Deflate, kèm mức thu nhỏ). main 8 luồng 275,5 MB cho 48,0 triệu ô (không nén).
  - Tiết kiệm: nhánh 103,9 MB, main 168,6 MB.
  - Vùng có màu đo bằng rasterio trên kênh alpha: nhánh 9.197,5 m², main 9.197,9 m², bằng độ phủ DEM 45,2%. Phần ảnh cắt cho từng dải không làm mất ô nào.
- **Lượt phản hồi 6,6 cm/px** đi qua `original` (`dense: 0`, nhánh `legacy`), không phải `standard`. Nhánh dùng cùng công thức ô Ortho cho `original`. Chưa đo lại riêng cấu hình đó.

### Sửa theo rà PR #92 (T022)
- **Ngân sách với ảnh lớn: lưới thô, không thiếu bộ nhớ.**
  - Công thức T021 giữ 16 byte mỗi điểm ảnh gốc cho mỗi bộ giải mã. Trong ortho.worker.ts `decode()`, chỉ ảnh `createImageBitmap` là đủ cỡ, và được đóng ngay sau khi vẽ. Khung vẽ và phần ảnh gửi dải theo `cam`, mà `cam` nhỏ lại khi ô thô hơn ô gốc.
  - Ảnh 100 MP ở 2 luồng 2048 MiB: 16 × 100,7 triệu = 1,61 GB, vượt nửa 1,07 GB. Số ô về sàn 1 triệu, tức khoảng 14 cm/px trên vùng helenenschacht. Bộ nhớ thật lúc đó chỉ khoảng 0,4 GB ảnh giải mã cộng 14 MB ô, nên không lỗi bộ nhớ.
  - Nay: ảnh 100 MP ở Tiết kiệm lấy màu từ nguồn 4.096 px, 38 triệu ô (khoảng 2,3 cm/px trên cùng vùng). helenenschacht không đổi: 6783 × 7944 ở Tiết kiệm, 11995 × 14047 ở 8 luồng (unit, cùng đầu vào với các lượt đo trên).
- **e2e resume:** lượt Chạy tiếp thứ nhất gặp ô cũ, tính lại Ortho, rồi dừng sau khi đã lưu ô mới, trước khi lưu kết quả. Lượt thứ hai khôi phục ô `algo: 2` ("Khôi phục Ortho"), ra bốn tệp giống từng byte bản chạy liền. Mở lại kết quả với mã ortho.tif đã lưu bị đổi thì report.json xuất ra khớp ortho.tif.

### Sửa theo rà PR #92 lượt hai (T024)
- **Phần ảnh gửi dải có thể quá một khung.**
  - Ảnh có tia góc không chạm đất (nhìn tới chân trời) có hộp phủ cả lưới, nên vào mọi dải. `crop()` trả cả khung khi một góc của dải nằm sau máy ảnh. `decode()` gửi mỗi dải một bản riêng.
  - Ảnh chụp thẳng nhưng xoay so với hướng bắc cũng có thể vượt: phần hộp trong một dải chiếu vào ảnh thành hình xiên, khung bao của nó có thể gần cả ảnh.
  - Ví dụ 8 luồng, 8192 MiB, ảnh 20 MP: 2 bộ giải mã × 6 dải × 2 lượt × 80 MB ≈ 1,9 GB, trong khi T022 tính khoảng 0,64 GB. Trước SPEC 118 mỗi dải cũng nhận một bản, nhưng của ảnh ≤ 3.200 px.
- **Cách sửa:** chia dải một lần ở ô đầu tiên, đo số khung lớn nhất (tổng diện tích phần ảnh một ảnh gửi các dải, chia diện tích khung). `orthoBudget` tính (1 + 2 × số khung) khung nguồn mỗi bộ giải mã. Ô thay đổi thì chia dải lại. Tỉ lệ này không phụ thuộc cỡ nguồn, chỉ lệch chút theo mép dải.
- **helenenschacht không đổi.** Tiết kiệm có một dải nên số khung ≤ 1. 6 luồng có tối đa 4 dải; với 4 khung lưới vẫn là 11995 × 14047 ở ô gốc (unit).
- **Mở lại kết quả:** mã ortho.tif khác mã đã ghi thì băm ortho.png trước. ortho.png khác mã trong báo cáo thì báo lỗi, không ghi mã mới. e2e thêm một byte sau cuối ortho.png đã lưu (cùng điểm ảnh, khác mã) và chờ lỗi đó.

## 4. Cụm ghep
(chưa làm)
