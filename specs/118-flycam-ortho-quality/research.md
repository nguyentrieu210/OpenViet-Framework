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

### Đã đổi (T030)
- **Bề mặt chiếu riêng cho Ortho (FR-1183):** `projectionSurface` trong quality.ts. Một luồng Ortho dựng nó trước khi chia dải, trên lưới DEM, từ mảng cao độ DSM đang có trong trang (không đọc lại dsm.tif). Ba bước:
  - **Bỏ ô nhiễu.** Mỗi khối khoảng 0,25 m lấy một trung vị và một MAD từ tối đa 11 × 11 mẫu của cửa sổ 1 m quanh khối (`shortcut:` trong mã: tính từng ô nếu thấy mép khối). Ô lệch trung vị quá max(0,3 m, 3 × 1,4826 × MAD) bị bỏ. Cửa sổ có MAD > 0,5 m bị bỏ cả, lệch chữ FR (xem dưới).
  - **Lấp lỗ bằng kéo-đẩy.** Trung bình 2 × 2 tới khi còn một ô, rồi từ mức thô xuống, mỗi ô trống lấy cao độ song tuyến của mức trên. Ở mức gốc chỉ lấp ô nằm trong hộp ảnh của ít nhất một ảnh (hộp đã dùng để chia dải, đổi sang ô DEM). Ngoài mọi hộp thì để trống.
  - **Làm mượt** Gauss σ = 0,3 m, tách hai chiều, cộng theo cặp đối xứng. Cặp có một bên trống thì tính tâm hai lần, nên mặt phẳng nghiêng giữ đúng cả ở mép lỗ.
- **Khi chiếu:** dải lấy cao độ bằng `heightAt`, song tuyến tại tâm ô Ortho (mép như `sampleColor`; một trong bốn ô kề trống thì trống), thay cho ô DEM gần nhất. Dải nhận thêm một hàng DEM cho phép nội suy.
- **DSM và DTM không đổi.** Bề mặt chiếu là bản sao. dsm.tif, dtm.tif, dsm.png và dtm.png ghi từ mảng cũ như trước.
- **`algo: 3`.** Ô Ortho lưu mới ghi `algo: 3`. Phần `algo: 2` (T021) hoặc không có `algo` (SPEC 117) bị bỏ, Ortho tính lại trên DEM đã lưu. e2e resume nay tiêm một phần `algo: 2`.
- **Unit** (scripts/flycam.test.mjs): mặt phẳng nghiêng giữ trong 1 mm; gai 2 m bị bỏ; lỗ 10 × 10 ô trong vùng phủ lấp đúng mặt phẳng trong 2 mm, lỗ ngoài vùng phủ để trống; dải nhiễu 1 m (+4 đến +24 m) về mặt phẳng trong 5 cm; hộp cao 1,5 m rộng 2 m giữ độ cao ở tâm trong 2 cm; `heightAt` đúng mặt phẳng tại bốn điểm, kể cả hai góc lưới.
- Dựng bề mặt mất khoảng 6 s cho DEM 3967 × 4646 (node, một luồng, i7).

### Vì sao bỏ cả cửa sổ có MAD > 0,5 m
- **Công thức FR-1183 đúng chữ** (bản đo `ghep0`) làm đoạn đường có xe xấu hơn main ở Tiết kiệm. Mảng sai màu trên cửa sổ phẳng 21,93 m² (main 6c5a747: 9,81 m² trên 5 cửa sổ phẳng; `ghep0` chỉ còn 4 cửa sổ phẳng, gốc 85178bb trên 4 cửa sổ đó 18,17 m²). Ảnh cắt: mặt đường kéo dài vệt cỏ, có thêm một bóng xe mờ.
- **DSM trên mặt đường bê tông chỉ có nhiễu.** Cửa sổ 1 m trên đường có p10–p90 từ 466 đến 483 m, trong khi mặt đất khoảng 462,3 m, MAD 3,3–4,4 m. Trung vị cũng nằm trong nhiễu, nên gần như không ô nào bị coi là lệch, và làm mượt dựng một sống cao khoảng 10 m trên mặt đường. Ảnh chiếu lên sống đó kéo cỏ bên đường vào mặt đường.
- Cỏ có MAD 0,12–0,35 m, nóc xe 0,14 m. DTM ở đoạn đường ra 451–459 m, nên không dùng DTM thay được.
- **Cách sửa:** cửa sổ có MAD > 0,5 m bị bỏ cả, và lỗ được lấp từ cỏ hai bên đường.
- **Chọn ngưỡng** bằng một bản dựng Ortho ngoại tuyến trên cùng DSM. Bản này lấy lại cách chọn ảnh và lấy màu của dải; máy ảnh lấy từ sparse.zip, khớp vào tâm máy ảnh trong báo cáo bằng phép đồng dạng, sai số lớn nhất 5e-9 m. Ngưỡng 0,5 m và 1 m cho cùng hình ở đoạn đường có xe và ở rừng cạnh MAX_0150. Chọn 0,5 m.
- **Đây là lệch khỏi chữ FR-1183,** vì FR chỉ bỏ ô lệch. Cần chủ dự án nhận hoặc bác. SC không đổi.

### Đo trên helenenschacht (19/12, 14:26–17:10)
Điều kiện như mục 3:
- Chromium headless `--disable-gpu`, `nice -n 10`, mỗi lúc một việc nặng (`flock`). Tùy chỉnh, chất lượng mặc định, Tự lưu tắt, sản phẩm GPS.
- Tiết kiệm = 960 px, 2 luồng, 2048 MiB. 8 luồng = 1800 px, 8 luồng yêu cầu (trang chạy 6), 8192 MiB.
- e2e `flycam.ortho.mjs` và `ortho_quality.py` của 15a3239 (cụm do, PR #91 chưa gộp) chép vào checkout, không commit.
- main = 6c5a747 (bản đang chạy), nhánh = bản cuối của T030, cả hai dựng vào `/dev/shm`. Số 85178bb lấy từ mục 2 của cụm do (PR #91, chưa gộp nên mục 2 ở đây còn trống): cùng e2e, cùng máy, sáng 19/12.
- Thời gian là bước ortho trong report.json của 3 lần Tạo Ortho sau Chạy tự động. Kèm tải 1 phút lúc bắt đầu lần đó và RSS đỉnh trang (VmHWM).

| Cấu hình | Bản | Lưới Ortho | Tạo Ortho, giây (3 lần) | Tải 1 phút | RSS đỉnh khi Tạo Ortho | Ortho trong Chạy tự động | ortho.tif |
|---|---|---|---|---|---|---|---|
| Tiết kiệm | 85178bb | 5047 × 5911, 2,61 cm/px | **35,3** (35,26 / 35,29 / 35,16) | 1,08 / 0,78 / 0,74 | 1258 / 1231 / 1234 MiB | 37,7 s | 168.564.752 byte |
| Tiết kiệm | main 6c5a747 | 6783 × 7944, 1,94 cm/px | **49,9** (49,92 / 49,88 / 50,05) | 1,02 / 0,76 / 1,47 | 1504 / 1593 / 1597 MiB | 54,0 s | 103.957.400 byte |
| Tiết kiệm | nhánh | 6783 × 7944, 1,94 cm/px | **98,6** (98,35 / 98,58 / 99,13) | 1,16 / 0,61 / 0,56 | 1783 / 1847 / 1775 MiB | 102,5 s | 199.408.469 byte |
| 8 luồng | 85178bb | 6335 × 7579, 2,04 cm/px | **25,0** (24,97 / 24,99 / 24,93) | 2,46 / 1,67 / 1,07 | 2128 / 1884 / 1868 MiB | 29,4 s | 267.658.208 byte |
| 8 luồng | main 6c5a747 | 11386 × 13622, 1,135 cm/px | **80,3** (79,97 / 80,31 / 80,55) | 1,55 / 1,17 / 1,75 | 3230 / 3291 / 3339 MiB | 85,2 s | 306.192.079 byte |
| 8 luồng | nhánh | 11386 × 13622, 1,135 cm/px | lỗi ở lần 1 (xem dưới) | | | 149,5 s | 574.300.267 byte (Chạy tự động) |

- 3 lần Tạo Ortho của mỗi bản ra ortho.tif giống từng byte (Tiết kiệm: main, `ghep0` và nhánh).
- **Vì sao Ortho chậm gấp đôi:** vùng có màu tăng từ 56,2% lên 92,4% lưới (kênh alpha của ortho.tif Tiết kiệm). Các lỗ DSM trong vùng ảnh phủ nay được lấp và tô màu, chủ yếu là rừng và rìa khu bay. Dựng bề mặt chiếu thêm khoảng 6 s.
- **SC-1185** (≤ 15 phút Tiết kiệm, ≤ 6 phút 8 luồng): Tiết kiệm 1,6 phút, đạt. 8 luồng chỉ có bước Ortho trong Chạy tự động: 149,5 s và 147,9 s (`ghep0`: 148,0 s), tức 2,5 phút. Theo các số này thì đạt, nhưng chưa có trung vị 3 lần Tạo Ortho.
- **Chạy tự động:** Tiết kiệm main 397 s, nhánh 438 s. RSS đỉnh cả lượt main 3975 MiB, nhánh 4026 MiB, đều ở Dựng điểm dày như mục 3. 8 luồng main 391 s, nhánh 458 s.
- **DSM và DTM giống từng byte:**
  - helenenschacht: dsm.tif, dtm.tif, dsm.png, dtm.png của main, `ghep0` và nhánh giống nhau ở cả hai cấu hình (SHA-256 bắt đầu bằng 20ef3dd495, 991872c019, 816cfd9bdd, 0805c396f0 ở Tiết kiệm; 7dc15ad1d0, beb456e0d5, 5412c67bbc, 14aa1ee479 ở 8 luồng).
  - e2e wasm (bản chép của `e2e/flycam.wasm.mjs` có thêm dòng in mã SHA-256 các tệp, chạy trên bản dựng main và nhánh): dsm.tif 9ad4823759e8, dsm.png 3ca121e5bc33, dtm.tif 42189c19b0da, dtm.png 9691aa6e6fc2, cloud.ply giống nhau. Bản nhánh chạy hết e2e, gồm cả phần resume ("algo 2 tiles redone, algo 3 tiles restored"). Bản main chạy e2e resume mới thì lỗi như mong đợi: main khôi phục ô `algo: 2` thay vì tính lại.

### 8 luồng: Tạo Ortho lại sau Chạy tự động lỗi
- **Hiện tượng.** Ở 8 luồng, lần Tạo Ortho đầu tiên ngay sau Chạy tự động lỗi "NotReadableError: The requested file could not be read…". Lỗi ở cả ba lượt của nhánh: `ghep0`, bản cuối và một lượt chẩn đoán lúc 17:01. main 6c5a747 cùng điều kiện chạy đủ 3 lần. Tiết kiệm không lỗi.
- Chạy tự động vẫn xong, ra ortho.tif 574.300.267 byte (main 306.192.079 byte). Sau lỗi, report.json vẫn là của Chạy tự động.
- **Lượt chẩn đoán** in df mỗi 5 s. Đĩa / còn 6,6 GB suốt lượt, /tmp không tăng, nên không thấy Chrome ghi blob ra đĩa.
- **Giả thuyết, chưa kiểm:** giới hạn blob của Chrome.
  - Trang giữ các tệp kết quả dạng Blob. Theo storage/browser/blob/README.md của Chromium, máy 64 bit giữ tối đa 2 GiB blob trong bộ nhớ. Phần vượt chỉ ghi ra đĩa khi vẫn để lại được ít nhất 4 GiB trống.
  - Kết quả của nhánh lớn hơn main (ortho.tif gần gấp đôi). Tạo Ortho lại dựng ortho.tif mới trong khi bản cũ vẫn còn giữ. i7 chỉ còn 6,6 GB đĩa.
- **Hệ quả cho số đo.** Số 8 luồng của nhánh là bước Ortho trong Chạy tự động (149,5 s; `ghep0` 148,0 s), và bộ đo chạy trên ortho.tif của Chạy tự động. Chưa có trung vị 3 lần, chưa có RSS đỉnh khi Tạo Ortho.
- **Cần tìm nguyên nhân trước khi gộp.** Nếu đúng là giới hạn blob, người dùng có máy ít đĩa trống cũng sẽ gặp lỗi này.

### ortho_quality (bộ đo 15a3239, METHOD 2)
- **Tệp gốc 85178bb dựng lại** bằng bộ đo 15a3239 từ `low-1.tif` và `high-1.tif` của cụm do, theo hai lệnh trong mục 2 của PR #91. Tóm tắt giống PR #91: Tiết kiệm 39 cửa sổ, 1,244, 18,85 m²; 8 luồng 41 cửa sổ, 1,225, 0,839 m².
- main 6c5a747 và nhánh đo `--like` tệp gốc đó, tức cùng ảnh, cùng cửa sổ trên mặt đất, cùng cờ phẳng. Cột "gốc cùng cửa sổ" là số 85178bb trên đúng các cửa sổ bản đó giữ lại.

| Cấu hình | Bản | Cửa sổ (bỏ thêm) | Độ nét trung vị | Gốc cùng cửa sổ | Cửa sổ phẳng | Mảng sai màu | Gốc cùng cửa sổ |
|---|---|---|---|---|---|---|---|
| Tiết kiệm | 85178bb | 39 | 1,244 | | 5 | 18,85 m², 33 mảng | |
| Tiết kiệm | main 6c5a747 | 29 (10) | 1,233 | 1,564 | 5 | 9,805 m², 31 mảng | 18,85 m² |
| Tiết kiệm | `ghep0` (FR đúng chữ) | 22 (17) | 0,701 | 1,248 | 4 | 21,93 m², 15 mảng | 18,17 m² |
| Tiết kiệm | nhánh | 29 (10) | **0,647** | 1,181 | 5 | **0,353 m², 1 mảng** | 18,85 m² |
| 8 luồng | 85178bb | 41 | 1,225 | | 2 | 0,839 m², 4 mảng | |
| 8 luồng | main 6c5a747 | 28 (13) | 1,352 | 1,551 | 2 | 0,731 m², 4 mảng | 0,839 m² |
| 8 luồng | nhánh (ortho.tif của Chạy tự động) | 32 (9) | **0,825** | 1,302 | 2 | **0 m², 0 mảng** | 0,839 m² |

- Cửa sổ phẳng Tiết kiệm, từng cửa sổ (85178bb / main / nhánh, m²): MAX_0045 10,23 / 1,80 / 0; MAX_0045 0,68 / 0,63 / 0,35; MAX_0043 7,72 / 7,16 / 0; MAX_0047 0,22 / 0,22 / 0; MAX_0047 0 / 0 / 0.
- Cửa sổ nhánh bỏ thêm ở Tiết kiệm: MAX_0081 và MAX_0005 (ECC không khớp, tương quan 0,34 và 0,47), MAX_0102 và MAX_0002 (dịch cục bộ 2,4–4,4 m hoặc không hội tụ). main bỏ các cửa sổ khác: MAX_0045, MAX_0102, MAX_0033, MAX_0002.
- **SC-1183, cửa sổ phẳng (giảm ≥ 80% so với main cùng cấu hình):**
  - Tiết kiệm: đạt. 0,353 m² so với 9,805 m² của main 6c5a747 (−96,4%) và 18,85 m² của 85178bb (−98,1%), trên cùng 5 cửa sổ phẳng.
  - 8 luồng: đạt trên số đo, nhưng mẫu nhỏ. 0 m² so với 0,731 m² của main và 0,839 m² của 85178bb (−100%). Chỉ có 2 cửa sổ phẳng (85178bb / main / nhánh: MAX_0045 0,84 / 0,73 / 0; MAX_0047 0 / 0 / 0), nên số này yếu.
- **SC-1183, đoạn đường có xe** (ảnh cắt `road-car`, tâm 610848; 5277714, cạnh 16 m, trong thư mục `*-crops` của từng lần đo):
  - main 6c5a747, cả hai cấu hình: khoảng một phần ba mặt đường phủ mảng cỏ vụn, mép xe có mảnh tối vương ra, cỏ phía trên bên trái có ô lệch màu. Giống 85178bb theo PR #91.
  - Nhánh Tiết kiệm: mặt đường sạch, không còn mảng cỏ, thấy vết nứt dọc như ảnh gốc MAX_0045. Xe liền, mép thẳng, hai người cạnh xe rõ. Còn các ô sáng tối hình thoi trên mặt đường: đó là đường nối giữa các ảnh có độ sáng khác nhau, phần của T031 (hoà trộn).
  - Nhánh 8 luồng: như Tiết kiệm. Mặt đường sạch, xe liền, còn các ô sáng tối hình thoi. Cây phía trên bên trái có mảng sáng hình đa giác, cũng là đường nối.
- **Độ nét và SC-1182:**
  - Nhánh thấp hơn main: Tiết kiệm 0,647 so với 1,233 (main) và 1,181 (85178bb cùng cửa sổ).
  - Một phần là nhiễu đã mất. Bình đồ hoàn hảo chỉ ra 0,84–0,99 (PR #91), còn cửa sổ phẳng trên đường của 85178bb ra 1,6–11,0 vì mảng cỏ. Ở nhánh, các cửa sổ đó còn 0,55–0,96.
  - Một phần là mờ thật, vì 0,647 thấp hơn bình đồ hoàn hảo. Ảnh cắt MAX_0150 (rừng): chỗ main để trống hoặc vỡ ô vuông, nhánh tô màu nhưng thành vệt kéo dài. Ở đó DSM có lỗ hoặc bị bỏ, bề mặt lấp từ xung quanh nằm thấp hơn tán cây nhiều mét, và mỗi ô lấy ảnh có góc nhìn khác nhau. T031 (ưu tiên ảnh nhìn thẳng, chọn ảnh theo khối, che khuất) nhắm đúng chỗ này. Chưa tách được bao nhiêu phần là nhiễu, bao nhiêu là mờ.
  - Theo vế ≥ 0,8: Tiết kiệm 0,647 chưa đạt; 8 luồng 0,825 trên 32 cửa sổ, đạt. main (1,352) và 85178bb (1,225) cũng qua 0,8, nên vế này không phân biệt được các bản.
  - Theo vế "≥ 2 lần main" ở Tiết kiệm: cần ≥ 2,47 (2 × 1,233 của 6c5a747) hoặc ≥ 2,49 (2 × 1,244 của 85178bb). Chưa đạt, và như PR #91 đã ghi, không bình đồ nào đạt được vế này. Chờ chủ dự án quyết định. SC không đổi.

### Còn lại sau T030
- **Cho T031:** đường nối độ sáng trên mặt đường (ô hình thoi), vệt kéo dài ở rừng đã lấp, độ nét ở Tiết kiệm.
- **8 luồng:** Tạo Ortho lại lỗi ở lần đầu. Chưa có trung vị 3 lần và RSS đỉnh khi Tạo Ortho của nhánh.
- **Thời gian:** bước Ortho chậm gấp đôi main vì tô màu thêm vùng đã lấp. Vẫn trong SC-1185.
- **Chờ chủ dự án:** lệch FR-1183 (bỏ cả cửa sổ MAD > 0,5 m) và cách đọc vế Tiết kiệm của SC-1182.

### Đã đổi (T031)
- **Che khuất (FR-1184):** `depthMap` trong quality.ts.
  - Mỗi ảnh có một bản đồ chiều sâu cỡ 1/8 ảnh (`DEPTH_STEP = 8`), dựng từ bề mặt chiếu ở lưới DEM, trong hộp của ảnh.
  - Mỗi tứ giác bốn tâm ô DEM kề nhau tô các điểm ảnh mà bốn góc của nó trùm, bằng chiều sâu gần nhất của bốn góc. Sau đó mỗi điểm ảnh lấy chiều sâu xa nhất trong 3 × 3 quanh nó (lý do ở dưới).
  - Một điểm bị che khi chiều sâu của nó > bản đồ × 1,02 + 0,1 m (`hidden`), như plan.md.
  - Bộ giải mã vẽ bản đồ của từng ảnh ngay sau khi giải mã, gửi một bản sao cho mỗi dải cùng phần ảnh. Mỗi bộ giải mã giữ một bản sao bề mặt chiếu; bộ cuối nhận luôn bản của luồng trang.
- **Nhãn theo khối (FR-1185):** `orthoLabels` trong quality.ts, chạy ở luồng Ortho số 0 ngay sau khi dựng bề mặt, trước mọi ô.
  - Khối B × B ô Ortho, B = round(0,3 m / ô), tức 15 ô ở Tiết kiệm (1,94 cm) và 26 ô ở 8 luồng (1,135 cm).
  - Điểm của ảnh tại tâm khối, trên bề mặt chiếu = cos góc tia so với phương đứng × (1 − khoảng cách tới tâm ảnh / nửa đường chéo) (`viewScore`). Bằng 0 nếu bị che hoặc ra ngoài ảnh. Ảnh điểm cao nhất thắng; bằng điểm thì ảnh đứng trước theo thứ tự máy ảnh thắng.
  - Bốn lượt làm mượt, mỗi lượt tính từ kết quả lượt trước: khối nhận nhãn phổ biến nhất trong 3 × 3 (bằng số thì nhãn nhỏ hơn) nếu điểm của nhãn đó ≥ 0,9 × điểm cao nhất của khối.
  - Nhãn chỉ phụ thuộc bề mặt và máy ảnh, nên ô khôi phục từ phần đã lưu không đổi được màu của ô khác.
- **Màu (FR-1185):**
  - Trọng số của ảnh ở mỗi khối là tỉ lệ khối mang nhãn của nó trong 3 × 3 (làm mờ 3 × 3 như plan.md), nội suy song tuyến từ tâm khối về ô. Dải chuyển rộng khoảng 3 khối (khoảng 90 cm) quanh đường nối.
  - Các ảnh có trọng số > 0 và thấy ô được trộn theo trung bình chạy theo thứ tự máy ảnh, nên tổng trọng số bằng 1. Ảnh có trọng số 0 thì bỏ qua ô ngay, không chiếu.
  - Ô mà không ảnh có nhãn nào thấy lấy màu của ảnh có điểm cao nhất trong các ảnh thấy nó. Không ảnh nào thấy thì để trống. Mảng `weights` sẵn có giữ cả hai trường hợp (> 0: tổng trọng số; < 0: trừ điểm), không thêm byte mỗi ô.
- **Không thêm bù sáng theo ảnh.** Ước lượng ngoại tuyến cho thấy nó không đưa được bậc sáng ở 8 luồng về ≤ 3 (mục dưới).
- **`algo: 4`.** Ô Ortho lưu mới ghi `algo: 4`; phần `algo: 3` (T030) bị bỏ và Ortho tính lại. e2e resume nay tiêm một phần `algo: 3`.
- **Nhãn cho bộ đo (SC-1184):** sau mỗi lần Ortho, trang để `globalThis.flycamOrthoLabels = { labels, columns, block, width, height }`. Không có trong giao diện, không ghi vào kết quả xuất. Bản e2e `flycam.ortho.mjs` chép từ cụm do (không commit) được sửa thêm để lưu mảng này, đổi thành GeoTIFF nhãn trên lưới Ortho và đưa vào `ortho_quality.py --labels`.
- **Unit** (scripts/flycam.test.mjs):
  - Hai ảnh nhìn thẳng cùng màu xám 100: mọi ô ra 100 dù trọng số thế nào (tổng 1).
  - Đường nối 100 | 160: ô 33–44 ra 100, 100, 107, 113, 120, 127, 133, 140, 147, 153, 160, 160; bước lớn nhất giữa hai ô kề là 7, tức 1/9 bậc 60 của đường nối cứng.
  - Hộp cao 4 m: ảnh A nghiêng 20° không tô phía sau hộp; ảnh B nhìn thẳng tô vào; không có B thì để trống. Phía tây, phía nam, nóc hộp và góc xa vẫn lấy A.
  - Vách cao 20 m trong 1 m quay về phía máy ảnh: không ô nào bị coi là che (bản đồ chỉ lấy chiều sâu gần nhất thì 880 ô bị che).
  - Sáu ảnh trên bề mặt gồ ghề: nhãn giống nhau qua hai lần chạy, mọi khối có nhãn, khối dưới mỗi ảnh mang nhãn của nó, mỗi nhãn là một vùng liền (4 hướng).

### Vì sao lấy chiều sâu xa nhất trong 3 × 3
- **Bản đầu của T031** dùng chiều sâu gần nhất của mỗi điểm ảnh bản đồ. Ở Tiết kiệm, rừng có nhiều lỗ trống và khối không nhãn.
- **Chẩn đoán ngoại tuyến** trên bề mặt chiếu và máy ảnh thật của một lượt Tiết kiệm (lấy ra từ trang bằng một bản dựng tạm, không commit), trong node:
  - 240.090 khối; 221.495 khối nằm trong khung ít nhất một ảnh, trung bình 28,3 ảnh mỗi khối.

| Bản đồ chiều sâu | Khối không ảnh nào thấy | Thời gian nhãn (node, một luồng) |
|---|---|---|
| Gần nhất của điểm ảnh (bản đầu) | 20.744 (9,37%) | 36 s |
| Gần nhất, rồi xa nhất trong 3 × 3 (đã chọn) | 13.404 (6,05%) | 31–37 s |
| Tam giác, chiều sâu nội suy tại tâm điểm ảnh | 15.452 (6,98%) | 68 s |
| Tam giác, xa nhất trong 2 × 2 tâm quanh điểm | 12.369 (5,58%) | 64 s |

- **Lý do:** một điểm ảnh bản đồ ở Tiết kiệm phủ khoảng 15 cm mặt đất. Mặt dốc hơn thế (mép tán cây sau làm mượt σ 0,3 m) đổi chiều sâu vài mét trong một điểm ảnh, nên tự che mình. Lấy xa nhất trong 3 × 3 sửa việc này với giá gần như bằng 0. Bản tam giác tốt hơn chút ít nhưng chậm gấp đôi.
- **Phần còn lại là che thật trên bề mặt chiếu.** Với 13.404 khối còn lại, ảnh "gần thấy" nhất vẫn sâu hơn bản đồ 3,4% (p10), 9,1% (trung vị), 31% (p90), tức vài mét. Đó là các hố hẹp của bề mặt chiếu trong rừng: DSM ở đó có lỗ hoặc bị bỏ (T030), lấp từ xung quanh. Không ảnh nào nhìn thấy đáy hố, nên theo FR-1184 để trống. Đổi ngưỡng 1,02 + 0,1 m không đổi được kết luận này.

### Bù sáng theo ảnh: ước lượng ngoại tuyến, không thêm
- SC-1184 đạt ở Tiết kiệm nhưng chưa đạt ở 8 luồng (dưới), nên theo FR-1185 có thể thêm bù sáng. Trước khi thêm, ước lượng nó giúp được bao nhiêu, trên bề mặt chiếu, máy ảnh và nhãn khối thật của lượt Tiết kiệm, với ảnh gốc giảm 1/4:
  - 22.406 cạnh khối nằm trên đường nối. 43.053 mẫu có cả hai ảnh của đường nối thấy cùng tâm khối.
  - Chênh độ sáng giữa hai ảnh tại cùng khối: trung vị 15,2 mức. Trung bình có dấu theo từng cặp ảnh (1290 cặp, như bộ đo lấy trung bình trên một đường nối): trung vị 9,35 mức.
  - Một hệ số RGB mỗi ảnh khớp tốt nhất (bình phương nhỏ nhất trên log, lặp Gauss–Seidel): hệ số từ 0,81 đến 1,33 (p5–p95). Chênh theo cặp ảnh còn 7,25 mức, tức giảm 22%.
- Phần còn lại là chênh theo vị trí trong khung và theo hướng nhìn (tán cây, cỏ), mà một hệ số mỗi ảnh không bù được.
- Kể cả nếu bậc 4,47 ở 8 luồng giảm đúng 22% thì vẫn còn khoảng 3,5 > 3. Vì vậy chưa thêm: tốn thêm một lượt giải mã mọi ảnh trước khi tô mà không đạt được SC-1184.

### 8 luồng: Tạo Ortho với hồ sơ Chromium lưu
- Bản đầu ở 8 luồng lỗi NotReadableError ở lần Tạo Ortho đầu như T030 (ngữ cảnh mặc định của Playwright, không lưu).
- Một bản chép tạm của e2e (không commit) mở Chromium bằng hồ sơ lưu trong /tmp (`launchPersistentContext`). Với hồ sơ này cả 3 lần Tạo Ortho của nhánh chạy được. Hồ sơ lên 154 MB trong lần đầu.
- Khớp giả thuyết giới hạn blob ở mục T030: ngữ cảnh không lưu không được đẩy blob ra đĩa, nên vượt 2 GiB là lỗi. Chưa chứng minh. Người dùng thật chạy hồ sơ lưu; trên máy còn dưới 4 GiB đĩa trống thì Chrome cũng không đẩy blob ra đĩa.
- Tiết kiệm vẫn đo bằng e2e thường, như main.

### Đo trên helenenschacht (19/12, 17:24–19:44)
Điều kiện như các mục trên. Khác ở:
- e2e `flycam.ortho.mjs` và `ortho_quality.py` lấy từ dc44aa0 (T015, METHOD 3 của cụm do), chép vào checkout và không commit. Mọi số dưới đây dùng cùng bộ đo này, nên không so được với bảng T030 (15a3239).
  - Nhánh do sau đó lên 149b27b (T016, T017). Hai thay đổi đó không đổi số đo trên ortho UTM: T016 chỉ đặt lại RSS đỉnh trước Chạy tự động, T017 chỉ từ chối hệ tọa độ kiểu Web Mercator.
- Tệp gốc 85178bb là `low-1.tif` và `high-1.tif` của cụm do đo lại bằng dc44aa0.
- main = 6c5a747 (bản đang chạy). "Nhánh, bản đầu" = T031 với bản đồ chiều sâu gần nhất và dải chuyển một khối (không làm mờ 3 × 3). "Nhánh" = bản commit này.

| Cấu hình | Bản | Tạo Ortho, giây (3 lần) | Tải 1 phút | RSS trước / đỉnh khi Tạo Ortho | Ortho trong Chạy tự động |
|---|---|---|---|---|---|
| Tiết kiệm | main 6c5a747 | **49,9** (49,90 / 49,92 / 49,77) | 0,82 / 2,36 / 1,17 | 474–482 / 1584, 1592, 1453 MiB | 53,5 s |
| Tiết kiệm | nhánh, bản đầu | **130,7** (130,70 / 130,44 / 131,65) | 0,79 / 0,72 / 0,64 | 479–490 / 1886, 1845, 1772 MiB | 134,8 s |
| Tiết kiệm | nhánh | **132,4** (132,45 / 132,25 / 133,37) | 1,12 / 1,26 / 1,23 | 475–484 / 1835, 1841, 1773 MiB | 134,9 s |
| 8 luồng | main 6c5a747 | **79,9** (80,20 / 79,90 / 79,93) | 1,77 / 1,07 / 1,30 | 462–484 / 3351, 3249, 3239 MiB | 84,7 s |
| 8 luồng | nhánh, bản đầu | lỗi ở lần 1 (NotReadableError, như T030) | | | 181,4 s |
| 8 luồng | nhánh (hồ sơ Chromium lưu, xem dưới) | **181,5** (181,67 / 181,26 / 181,48) | 1,27 / 2,00 / 1,08 | 452–512 / 4289, 4233, 4298 MiB | 183,8 s |

- Lưới Ortho như main: Tiết kiệm 6783 × 7944, 1,94 cm/px; 8 luồng 11386 × 13622, 1,135 cm/px.
- **Vì sao chậm hơn T030 khoảng 34 s ở Tiết kiệm** (98,6 s ở bảng T030): chủ yếu là lượt nhãn, chạy một luồng trước mọi ô. Trong node nó mất 18 s cho 176 bản đồ chiều sâu và 240.090 khối ở kích thước tổng hợp, 31–37 s trên bề mặt thật khi máy có tải.
- **Vùng có màu** (kênh alpha ortho.tif Tiết kiệm): main 56,2%, T030 92,4%, nhánh bản đầu 85,4%, nhánh 87,3% (8 luồng 87,6%). Phần T030 có màu mà nhánh để trống là các hố của bề mặt chiếu trong rừng.
- **Nhãn Tiết kiệm:** 2505 vùng liền (bản đầu 4679), trong đó 1512 vùng chỉ một khối (bản đầu 3161), phần lớn quanh các hố ở rừng. Ở đất trống mỗi ảnh giữ một vùng lớn.

### ortho_quality (bộ đo dc44aa0, METHOD 3)

| Cấu hình | Bản | Cửa sổ | Độ nét trung vị | Gốc cùng cửa sổ | Cửa sổ phẳng | Mảng sai màu | Gốc cùng cửa sổ | Bậc sáng ở đường nối, trung vị |
|---|---|---|---|---|---|---|---|---|
| Tiết kiệm | main 6c5a747 | 29 | 0,760 | 0,954 | 5 | 9,805 m², 31 mảng | 18,85 m² | (không có nhãn) |
| Tiết kiệm | nhánh, bản đầu | 30 | 0,702 | 0,954 | 4 | 0 m² | 11,13 m² | 3,51 (124 đường nối), chưa đạt |
| Tiết kiệm | nhánh | 32 | **0,706** | 0,954 | 4 | **0 m², 0 mảng** | 11,13 m² | **2,79** (108 đường nối) |
| 8 luồng | main 6c5a747 | 28 | 0,789 | 0,831 | 2 | 0,731 m² | 0,839 m² | (không có nhãn) |
| 8 luồng | nhánh | 30 | **0,795** | 0,837 | 2 | **0 m², 0 mảng** | 0,839 m² | **4,47** (73 đường nối), chưa đạt |

- **Trên 26 cửa sổ Tiết kiệm cả gốc, main và nhánh cùng đo được:** độ nét 0,954 / 0,762 / 0,708; 4 cửa sổ phẳng 11,13 / 2,646 / 0 m²; bậc sáng của nhánh trên 26 cửa sổ này 3,54 (89 đường nối).
- **Cửa sổ nhánh không đo được ở Tiết kiệm:** MAX_0045 (một cửa sổ không phẳng, dịch cục bộ 2,77 m), MAX_0005 (3,44 m), MAX_0102 ×3 (ECC 0,41), MAX_0150 (2,64 m), MAX_0043 ("scale off", cả ảnh). MAX_0043 là cửa sổ phẳng có mảng sai màu lớn của gốc (7,72 m²) và main (7,16 m²), nằm cạnh đoạn đường có xe. Bản đầu và T030 cũng mất cửa sổ này.
- **Trên 22 cửa sổ 8 luồng cả ba cùng đo:** độ nét 0,858 / 0,789 / 0,792; 2 cửa sổ phẳng 0,839 / 0,731 / 0 m²; bậc sáng của nhánh 4,19 (58 đường nối). Nhánh không đo được MAX_0167 ×4 (ECC 0,43), MAX_0102 ×4 (ECC 0,48), MAX_0114 ×3 (ECC 0,35); main mất 13 cửa sổ, phần lớn ở MAX_0167 và MAX_0124.
- 3 lần Tạo Ortho của nhánh ở mỗi cấu hình ra cùng nhãn khối (SHA-256 của mảng nhãn giống nhau) và cùng tóm tắt ortho_quality. ortho.tif lần 2 và 3 đã bị xoá trước khi so byte; kết quả xác định từng byte được kiểm bằng e2e resume (dưới).

### Kết luận theo SC (T031)
- **SC-1182, độ nét:**
  - Vế ≥ 0,8 ở 8 luồng: nhánh 0,795 trên 30 cửa sổ, chưa đạt, sát ngưỡng. main 6c5a747 0,789 trên 28 cửa sổ; 85178bb 0,837 trên đúng 30 cửa sổ của nhánh.
  - Vế "≥ 2 lần main" ở Tiết kiệm: cần ≥ 1,52 (2 × 0,760 của 6c5a747) hoặc ≥ 1,91 (2 × 0,954 của 85178bb trên cùng cửa sổ). Nhánh 0,706, chưa đạt. Vế này vẫn chờ chủ dự án quyết định (mục T030). SC không đổi.
  - Nhánh thấp hơn main ở hầu hết cửa sổ rừng (MAX_0005, MAX_0049, MAX_0098: 0,57–0,89 so với 0,64–1,09) và cao hơn ở cửa sổ đường (MAX_0045: 0,52–0,76 so với 0,23–0,52, nơi số của main cao vì mảng cỏ).
- **SC-1183, mảng sai màu:**
  - Cửa sổ phẳng Tiết kiệm: 0 m² trên 4 cửa sổ, so với 2,646 m² của main và 11,13 m² của 85178bb trên cùng 4 cửa sổ (−100%). Trên cả 5 cửa sổ phẳng của main là 9,805 m²; cửa sổ thứ năm (MAX_0043) nhánh không đo được.
  - Cửa sổ phẳng 8 luồng: 0 m² trên 2 cửa sổ, so với 0,731 m² (main) và 0,839 m² (85178bb), −100%, nhưng mẫu nhỏ.
  - Đoạn đường có xe (ảnh cắt `road-car`, tâm 610848; 5277714, cạnh 16 m), Tiết kiệm: main 6c5a747 có mảng cỏ phủ khoảng một nửa mặt đường và xe vỡ mảnh. Nhánh: mặt đường sạch, xe liền và rõ, người đi bộ cạnh xe rõ, không còn ô sáng tối hình thoi của T030. 8 luồng cũng vậy. Đạt.
- **SC-1184, đường nối:** Tiết kiệm 2,79 ≤ 3 trên 108 đường nối của 32 cửa sổ, đạt theo số của bộ đo. 8 luồng 4,47 trên 73 đường nối của 30 cửa sổ, chưa đạt (4,19 trên 22 cửa sổ chung). Cửa sổ 8 luồng phần lớn là tán cây (MAX_0122, MAX_0098, MAX_0063, MAX_0150, MAX_0132), nơi hai ảnh thấy cùng tán lá từ hai phía, sáng tối khác nhau theo hướng nhìn. Bản đầu (dải chuyển một khối) ra 3,51, nên làm mờ 3 × 3 của plan.md là cần. Trên 26 cửa sổ chung với main thì ra 3,54, tức số này còn sát ngưỡng và phụ thuộc cửa sổ nào đo được.
- **SC-1185, thời gian:** Tiết kiệm 132,4 s = 2,2 phút ≤ 15 phút, đạt. 8 luồng 181,5 s = 3,0 phút ≤ 6 phút, đạt (trung vị 3 lần Tạo Ortho với hồ sơ Chromium lưu; Ortho trong Chạy tự động 183,8 s).
- **SC-1186:** dừng rồi Chạy tiếp ra ortho.tif giống từng byte (e2e wasm, phần resume: 4 mã SHA-256 giống nhau; ô `algo: 3` bị tính lại, ô `algo: 4` được khôi phục). Kết quả cũ vẫn mở được (e2e wasm, viewer, quick). DSM và DTM không đổi so với T030: T031 không sửa phần dựng và ghi DSM, DTM.
- **RSS và orthoBudget:**
  - Tiết kiệm: đỉnh 1835 / 1841 / 1773 MiB, trước khi Tạo Ortho 475–484 MiB, trong 2,5 GiB của SC-1181. T030 ra 1783 / 1847 / 1775 MiB, bản đầu 1886 / 1845 / 1772 MiB, nên T031 không thêm bộ nhớ đáng kể ở cấu hình này: chỉ có một bộ giải mã và nó nhận luôn bề mặt của luồng trang.
  - 8 luồng: đỉnh 4289 / 4233 / 4298 MiB, trước 452–512 MiB, tức Ortho thêm khoảng 3,8 GiB, trong nửa 8192 MiB mà orthoBudget dành cho nó. main 3239–3351 MiB.
  - Bộ đệm mới của T031: mỗi bộ giải mã từ bộ thứ hai giữ một bản bề mặt chiếu (4 byte mỗi ô DEM, khoảng 64 MB ở 8 luồng, nơi có 2 bộ giải mã); một bản đồ chiều sâu 0,4 MB (Tiết kiệm) đến 1,25 MB (8 luồng), mỗi dải giữ một hai bản mỗi bộ giải mã; nhãn 2 byte mỗi khối. Không thêm byte mỗi ô Ortho.
  - **orthoBudget không đổi.** Ở Tiết kiệm, nơi ngân sách quyết định cỡ ô, phần thêm bằng 0. Ở 8 luồng, cỡ ô theo điểm ảnh gốc chứ không theo ngân sách, và phần thêm khoảng 0,1 GiB.
  - Ghi chú: ở Tiết kiệm, Ortho thêm khoảng 1,36 GiB, hơn nửa 1 GiB mà mô hình giả định (main 6c5a747 khoảng 1,1 GiB). Phần vượt đến từ bề mặt chiếu của T030, không từ T031. SC-1181 vẫn đạt.

### Còn lại sau T031
- **Rừng:** bề mặt chiếu ở rừng có hố và vách dốc (T030). Ảnh chiếu lên đó thành vệt xoáy quanh các lỗ trống; lỗ là đáy hố không ảnh nào thấy. Che khuất không sửa được bề mặt. Cần một bề mặt tốt hơn ở rừng, hoặc chủ dự án chấp nhận tô ô không ảnh nào thấy từ ảnh có điểm cao nhất (trái chữ FR-1184).
- **Độ nét Tiết kiệm:** 0,706, thấp hơn main 0,760 trên cùng bộ đo. Vế "≥ 2 lần main" chờ chủ dự án.
- **SC-1184 ở Tiết kiệm sát ngưỡng:** 2,79 trên cửa sổ của bộ đo, 3,54 trên 26 cửa sổ chung với main. Nếu đọc theo tập cửa sổ chung thì cần bù sáng theo ảnh; theo ước lượng, nó có thể đưa 3,54 về khoảng 2,8.
- **SC-1184 ở 8 luồng:** 4,47 > 3. Bù sáng một hệ số RGB mỗi ảnh, theo ước lượng ngoại tuyến ở trên, giảm tối đa khoảng 22%, tức còn khoảng 3,5. Cần chủ dự án quyết định: nhận số này, hoặc cho phép cách khác ngoài FR-1185 (bù theo vị trí trong khung ảnh, dải trộn rộng hơn plan).
- **SC-1182 ở 8 luồng:** 0,795, thiếu 0,005 so với 0,8. main 0,789 cũng chưa đạt với bộ đo này.
- **8 luồng, ngữ cảnh không lưu:** Tạo Ortho lại sau Chạy tự động vẫn lỗi NotReadableError. Số 8 luồng ở trên đo bằng hồ sơ Chromium lưu.
- **MAX_0043** (cửa sổ phẳng cạnh đoạn đường có xe) không đo được trên nhánh ("scale off"), từ T030.
- **Chờ chủ dự án** (từ T030): lệch FR-1183 và cách đọc vế Tiết kiệm của SC-1182.

### Sửa theo rà PR #93 (T032)
Rà PR #93 nêu hai lỗi quan trọng và bốn nit. Cả sáu đều đúng khi đọc lại mã hoặc chạy lại.

- **Bộ đệm mẫu của bề mặt chiếu (FR-1183, quan trọng).**
  - Vòng lặp lấy (⌊2·reach/stride⌋ + 1)² mẫu trong cửa sổ 1 m, nhưng bộ đệm chỉ có (2·⌊reach/stride⌋ + 1)² chỗ. Thiếu chỗ khi reach mod stride ≥ stride/2: reach 9, 11, 14, 17–19, 22–24, 28–29, ...
  - Ghi quá cuối `Float64Array` bị bỏ qua mà không báo lỗi. Khi đó trung vị và MAD lấy hạng n/2 trong số mẫu vừa chỗ, tức các hàng phía bắc của cửa sổ, ở khoảng phân vị 62 thay vì 50.
  - helenenschacht: ô DEM 8 luồng 3,52 cm cho reach 14, stride 3, tức 100 mẫu cho 81 chỗ. Tiết kiệm 3,32 cm cho reach 15: 121 mẫu, 121 chỗ, không đổi. Vì vậy số 8 luồng của T031 bị lệch, số Tiết kiệm thì đúng.
  - Sửa: bộ đệm (⌊2·reach/stride⌋ + 1)².
  - Unit FR-1183 thêm một bậc 6 m ở ô 3,5215 cm (reach 14, stride 3), cạnh ở hàng 27 rồi ở cột 27. Ô bị bỏ ở hai lần phải trùng nhau qua chuyển vị. Hỏng trước khi sửa (thiếu các hàng phía nam), đạt sau.
- **NotReadableError ở 8 luồng (quan trọng).** Nguyên nhân là giới hạn Blob của Chromium. Đã chứng minh như sau.
  - Chromium 64 bit giữ tối đa 2 GiB dữ liệu Blob trong bộ nhớ. Ngữ cảnh không lưu (mặc định của Playwright, cửa sổ ẩn danh) không đẩy Blob ra đĩa. Blob làm tổng vượt mức thành `BlobStatus::ERR_OUT_OF_MEMORY`; đọc nó ra NotReadableError.
  - Probe (bản nháp, không commit) giữ các Blob 200 MiB. Ngữ cảnh mặc định lỗi ở Blob đưa tổng lên 2200 MiB; hồ sơ lưu đọc được cả 2600 MiB.
  - Blob tạm của từng ô (zlib) không phải nguyên nhân: 1 GiB ô tạm trong lúc giữ 1400 MiB vẫn đọc được một Blob 400 MiB ở cả hai chế độ.
  - chrome://blob-internals, mở từ trang thứ hai cùng ngữ cảnh, với bản nhánh trước khi sửa ở 8 luồng:
    - Sau Chạy tự động có 1492 MiB Blob trong bộ nhớ: ortho.tif 522,7, ortho.png 349,1, cloud.ply 392,2, dsm.tif và dtm.tif mỗi tệp 92,5 MiB.
    - Ở lần Tạo Ortho đầu, ortho.png mới được nhận (tổng 1834 MiB). ortho.tif mới thành ERR_OUT_OF_MEMORY, vì bình đồ cũ đang hiện vẫn được giữ. Trang báo "ortho.tif: NotReadableError".
  - main không chạm mức vì bình đồ nhỏ hơn. 6c5a747 giữ cả bình đồ cũ và mới (ortho.tif 292,0 MiB, ortho.png 207,8 MiB mỗi bản), tổng 1661 MiB. 85178bb tổng 1278 MiB.
  - Bình đồ của nhánh lớn gần gấp đôi vì có màu ở 87% lưới thay vì 56%, và ảnh trộn nén kém hơn.
  - Sửa (HostedFlycam.tsx): khi một lượt sẽ làm Ortho mới trên kết quả đang hiện (Tạo Ortho, hoặc Chạy tự động với hồ sơ có Ortho), lượt đó thả bình đồ cũ trước.
    - ortho.png và ortho.tif bị xoá khỏi bộ tệp và khỏi `report.files`, và Bình đồ đóng. Trang chỉ còn giữ một bình đồ.
    - Nếu đổi chất lượng vừa xoá kết quả đang hiện thì kết quả đó không hiện lại.
  - Hệ quả cho người dùng: trong lúc Tạo Ortho lại, khung Bình đồ đóng. Nếu lượt bị dừng hoặc lỗi thì bình đồ cũ không còn trong phiên; bản tự lưu, nếu có, vẫn giữ nó. Trước đây bình đồ cũ vẫn hiện trong lúc chạy.
  - Đổi chất lượng thì kết quả đang hiện đã bị xoá khỏi giao diện từ trước, nhưng lượt chạy vẫn giữ tệp của nó để dùng lại; sửa trên thả bình đồ cũ ở cả hai trường hợp. Giao diện chỉ khác ở lần Tạo Ortho lại cùng chất lượng, như e2e flycam.ortho ở 8 luồng.
  - e2e wasm: trên kết quả mở lại, Tạo Ortho lại cùng chất lượng thì nút Bình đồ phải tắt trong lúc chạy và bật lại khi xong. Hỏng trên bản trước khi sửa ("Bình đồ stayed open while Tạo Ortho ran again"), đạt sau. Bản đầu của kiểm tra này đặt ở lần Tạo Ortho có đổi chất lượng, nên đạt cả trên bản cũ; vì vậy nó được chuyển sang lần cùng chất lượng.
  - helenenschacht 8 luồng, ngữ cảnh mặc định: cả 3 lần Tạo Ortho sau Chạy tự động đều xong. Blob trong bộ nhớ là 1533 MiB sau Chạy tự động, 1540 / 1534 / 1520 MiB sau mỗi lần, không còn ERR_OUT_OF_MEMORY.
- **Viền bóng che khuất (FR-1184, nit).**
  - Lấy chiều sâu xa nhất trong 3 × 3 làm vật che hụt một điểm ảnh bản đồ ở mỗi mép. Vật che rộng không quá 2 điểm ảnh bản đồ không che gì.
  - Một điểm ảnh bản đồ phủ khoảng 15 cm mặt đất ở Tiết kiệm và khoảng 9 cm ở 8 luồng.
  - Unit hộp cao thêm kiểm tra ngay phía sau hộp. Theo tia thật, hàng 40 bị che từ x = 4,55 đến 7,45 m; bản đồ che 4,55–7,15 m, nên ba ô 7,25–7,45 m vẫn lấy màu ảnh nghiêng.
  - Mã ghi chú giá này. Cách làm giữ nguyên (lý do ở mục T031: bản tam giác chậm gấp đôi).
- **Ngân sách Ortho (FR-1181, nit).**
  - `orthoBudget` nhận thêm số ô DEM. Mỗi bộ giải mã từ bộ thứ hai giữ một bản bề mặt chiếu, 4 byte mỗi ô.
    - helenenschacht 8 luồng: DEM 3671 × 4392 = 16,12 triệu ô, 61,5 MiB mỗi bản. Có 2 bộ giải mã nên thêm một bản. Cỡ ô vẫn 11995, vì lưới 8 luồng theo điểm ảnh gốc chứ không theo ngân sách.
    - Tiết kiệm chỉ có một bộ giải mã nên ngân sách không đổi (unit: DEM 3967 × 4646 ra đúng số cũ).
    - Unit 16 luồng, DEM 10⁸ ô: 5 bộ giải mã, phần giữ thêm 16 × 10⁸ byte, số ô giảm 16 × 10⁸ / 14.
  - Không tính phần tạm của luồng Ortho số 0 khi dựng bề mặt và nhãn (khoảng 3,6 lần DEM 4 byte, tức khoảng 221 MiB ở 8 luồng). Phần đó xong trước khi luồng này nhận dải đầu tiên, nên không cộng cùng lúc với phần ngân sách tính cho dải.
  - ORTHO_CELL_BYTES = 14 chưa đo lại. Đổi số này đổi lưới Tiết kiệm, nên phải đo lại SC-1181 tới SC-1185 ở Tiết kiệm. Để T034.
- **Móc nhãn cho bộ đo (SC-1184, nit).** `globalThis.flycamOrthoLabels` nay chỉ được đặt khi trang mở với `?orthoLabels`. Bản chạy thật không giữ thêm tham chiếu tới mảng nhãn.
- **Tái lập số đo (nit).**
  - **Xuất nhãn:** bản e2e chẩn đoán (chép từ cụm do, không commit) mở trang với `?orthoLabels` và lấy mảng nhãn sau mỗi Tạo Ortho. Nó đổi mảng thành GeoTIFF nhãn: mỗi nhãn khối lặp trên B × B ô của lưới ortho.tif, cùng phép biến đổi và hệ tọa độ, nhãn 0 là trống. Bước này chỉ commit được vào `e2e/flycam.ortho.mjs` sau khi PR #91 gộp: T033.
  - **Bộ đo:** mọi số của T032 dùng `ortho_quality.py` và `e2e/flycam.ortho.mjs` của nhánh do tại db64638, chép vào checkout, không commit.
    - Nhánh do nay ở a88ee58 (T040: đọc bình đồ 16 bit và float, đường dẫn có dấu, GPS hỏng). Bình đồ ở đây là 8 bit, UTM, đường dẫn không dấu.
    - Trên main 6c5a747 ở 8 luồng, db64638 ra đúng số của dc44aa0 (28 cửa sổ, độ nét 0,789, 0,731 m²). T033 đo lại bằng bộ đo cuối.
  - **Ngữ cảnh:** ở 8 luồng, mọi bản nay đo trong cùng ngữ cảnh mặc định của Playwright (`browser.newContext`). Ở T031, main đo trong ngữ cảnh mặc định, còn nhánh đo bằng hồ sơ lưu.
  - **MAX_0043 ("scale off"):** bộ đo khớp cả ảnh vào bình đồ bằng một phép đồng hình (ECC), rồi đòi tỉ lệ của nó tại tâm ảnh nằm trong 0,8–1,25 lần tỉ lệ EXIF. Một bản chép tạm của bộ đo in tỉ lệ này cho mọi ảnh (Tiết kiệm):
    - Trên nhánh, MAX_0043 khớp với tương quan 0,841 nhưng tỉ lệ 0,475, nên bộ đo bỏ cả bốn cửa sổ của ảnh. 10 ảnh còn lại ra 0,88–1,16.
    - Trên 85178bb, cùng bước ra 0,981 (tương quan 0,722). Ở đó bộ đo cũng chỉ đo được một trong bốn cửa sổ của ảnh này; ba cửa sổ kia lệch cục bộ 2,3–6,0 m.
    - Vì sao phép khớp trên nhánh rơi về nửa tỉ lệ thì chưa tìm ra: bộ đo không cắt ảnh cho ảnh đã bỏ.

### Đo trên helenenschacht (19/12, 20:50–22:25), bộ đo db64638
Điều kiện như các mục trên: i7 dùng chung với production, ảnh đọc tại chỗ trong `/dev/shm`, Chromium headless `--disable-gpu`, `nice -n 10`, mỗi lúc một việc nặng. Các bản chạy liền nhau. Thời gian là bước ortho trong report.json. Blob là tổng dữ liệu Blob trong bộ nhớ theo chrome://blob-internals.

| Cấu hình | Bản | Tạo Ortho, giây | Tải 1 phút | RSS trước / đỉnh khi Tạo Ortho | Blob sau Chạy tự động / sau Tạo Ortho |
|---|---|---|---|---|---|
| 8 luồng | main 85178bb | 24,8 (1 lần; lưới 6335 × 7579, 2,04 cm) | 2,0 | 461 / 1938 MiB | 992 / 1278 MiB |
| 8 luồng | main 6c5a747 | **91,8** (91,78 / 96,83 / 87,77) | 1,74 / 3,21 / 2,76 | 464–487 / 3315, 3313, 3216 MiB | 1146 / 1628, 1627, 1661 MiB |
| 8 luồng | nhánh trước khi sửa (d4957d7) | lỗi ở lần 1 (ERR_OUT_OF_MEMORY) | | | 1492 / 1834 MiB và ortho.tif lỗi |
| 8 luồng | nhánh (T032) | **181,2** (181,74 / 181,07 / 181,24) | 1,31 / 1,18 / 1,42 | 475–518 / 4260, 4228, 4250 MiB | 1533 / 1540, 1534, 1520 MiB |
| Tiết kiệm | main 85178bb | 35,2 (1 lần; lưới 5047 × 5911, 2,61 cm) | 1,1 | 470 / 1266 MiB | 900 / 1098 MiB |
| Tiết kiệm | nhánh (T032) | 133,0 (1 lần) | 0,93 | 479 / 1797 MiB | 987 / 988 MiB |

- Lưới Ortho 8 luồng của main 6c5a747 và nhánh: 11386 × 13622, 1,135 cm/px.
- main 6c5a747 chậm hơn ở T031 (79,9 s) khi tải cao hơn (1,7–3,2 so với 1,1–1,8). Nhánh ở 8 luồng ra 181,2 s, như 181,5 s của T031 trong hồ sơ lưu.
- Vùng có màu 8 luồng (kênh alpha ortho.tif): nhánh 87,2% (T031: 87,6%).

| Cấu hình | Bản | Cửa sổ | Độ nét trung vị | Gốc cùng cửa sổ | Cửa sổ phẳng, mảng sai màu | Gốc cùng cửa sổ | Bậc sáng ở đường nối, trung vị |
|---|---|---|---|---|---|---|---|
| 8 luồng | main 85178bb | 41 | 0,827 | | 2: 0,839 m², 4 mảng | | (không có nhãn) |
| 8 luồng | main 6c5a747 | 28 | 0,789 | 0,831 | 2: 0,731 m², 4 mảng | 0,839 m² | (không có nhãn) |
| 8 luồng | nhánh (T032) | 33 | **0,797** | 0,832 | 2: **0 m², 0 mảng** | 0,839 m² | **3,29** (74 đường nối) |
| Tiết kiệm | main 85178bb | 39 | 0,954 | | 5: 18,85 m², 33 mảng | | (không có nhãn) |
| Tiết kiệm | nhánh (T032) | 32 | **0,706** | 0,954 | 4: **0 m², 0 mảng** | 11,13 m² | **2,79** (108 đường nối) |

- **24 cửa sổ 8 luồng cả ba bản cùng đo:** độ nét 0,858 / 0,810 / 0,804 (85178bb / 6c5a747 / nhánh); 2 cửa sổ phẳng 0,839 / 0,731 / 0 m²; bậc sáng của nhánh 3,21 (62 đường nối).
- **Cửa sổ 8 luồng nhánh không đo được:** MAX_0102 ×4 (ECC không hội tụ ở 0,1 m), MAX_0114 ×4 (ECC 0,32), MAX_0150 (dịch cục bộ 2,25 m). main mất MAX_0167, MAX_0124 ×4, MAX_0049 ×4, MAX_0102 ×4. Ở T031 nhánh mất thêm MAX_0167 ×4.
- 3 lần Tạo Ortho của nhánh ra cùng tóm tắt ortho_quality.
- e2e của bộ đo kết thúc bằng "lost windows the base measured" cho main 6c5a747 (13 cửa sổ) và nhánh (8 ở 8 luồng, 7 ở Tiết kiệm). Đây là điều kiện của bộ đo, không phải SC; các số trên lấy trước bước đó.
- **Tiết kiệm không đổi so với T031:** nhánh ra đúng số của T031 (32 cửa sổ, 0,706, 0 m², 2,79 trên 108 đường nối). Điều này khớp với việc bộ đệm đã đủ chỗ ở ô 3,32 cm và ngân sách không đổi khi chỉ có một bộ giải mã. Tạo Ortho 133,0 s (T031: 132,4 s).
- main 6c5a747 ở Tiết kiệm không đo lại, vì T032 không đổi gì ở đó. Số của nó ở mục T031: 0,760 trên 29 cửa sổ, bộ đo dc44aa0.

### Kết luận theo SC (T032)
- **SC-1182, độ nét:**
  - Vế ≥ 0,8 ở 8 luồng: nhánh 0,797 trên 33 cửa sổ của bộ đo, chưa đạt (thiếu 0,003). Trên 24 cửa sổ chung là 0,804, so với 0,810 của main 6c5a747 và 0,858 của 85178bb.
  - Vế "≥ 2 lần main" ở Tiết kiệm: nhánh 0,706 trên 32 cửa sổ. Cần ≥ 1,52 nếu đọc là 2 × 0,760 của 6c5a747, hoặc ≥ 1,91 nếu đọc là 2 × 0,954 của 85178bb trên cùng 32 cửa sổ. Chưa đạt theo cả hai cách đọc. Vế này vẫn chờ chủ dự án quyết định; SC không đổi.
- **SC-1183, mảng sai màu:** 8 luồng 0 m² trên 2 cửa sổ phẳng, so với 0,731 m² (main 6c5a747) và 0,839 m² (85178bb): −100%, mẫu nhỏ. Tiết kiệm 0 m² trên 4 cửa sổ phẳng, so với 11,13 m² của 85178bb trên cùng cửa sổ: −100%. Đạt.
- **SC-1184, đường nối:**
  - 8 luồng 3,29 trên 74 đường nối, chưa đạt, nhưng gần hơn 4,47 của T031. Số T031 bị lệch vì bộ đệm (mục trên). Bộ đo và ngữ cảnh cũng đã đổi, nên không tách được phần của từng thay đổi; trên main 6c5a747 hai bộ đo ra cùng số.
  - Tiết kiệm 2,79 ≤ 3 trên 108 đường nối, đạt theo số của bộ đo, như T031.
- **SC-1185, thời gian:** 8 luồng 181,2 s = 3,0 phút ≤ 6 phút, đạt, nay trong ngữ cảnh mặc định. Tiết kiệm 133,0 s = 2,2 phút ≤ 15 phút, đạt.
- **SC-1181, bộ nhớ:** Tiết kiệm đỉnh 1797 MiB ≤ 2,5 GiB, đạt. 8 luồng đỉnh 4260 / 4228 / 4250 MiB; Ortho thêm khoảng 3,7 GiB, trong nửa 8192 MiB.
- **SC-1186:** T032 không đổi phần lưu và chạy tiếp; e2e wasm (resume) chạy trong verify.

### Còn lại sau T032
- **SC-1182 ở 8 luồng:** 0,797 trên cửa sổ của bộ đo, thiếu 0,003. Vế Tiết kiệm "≥ 2 lần main" chờ chủ dự án.
- **SC-1184 ở 8 luồng:** 3,29 > 3. Ước lượng ở T031 cho thấy bù sáng một hệ số mỗi ảnh giảm chênh theo cặp ảnh khoảng 22%; nếu bậc sáng giảm đúng như vậy thì còn khoảng 2,6. Cần ước lượng lại trên bề mặt sau T032 trước khi thêm.
- **MAX_0043:** vì sao phép khớp của bộ đo rơi về nửa tỉ lệ trên nhánh thì chưa rõ (mục trên).
- **T033:** e2e flycam.ortho xuất nhãn sau khi PR #91 gộp, rồi đo lại hai cấu hình bằng bộ đo cuối trong cùng ngữ cảnh.
- **T034:** đo lại ORTHO_CELL_BYTES.
- **Bình đồ cũ khi Tạo Ortho lại bị dừng:** không còn trong phiên (hệ quả của sửa NotReadableError). Giữ được nó thì phải để bình đồ ra đĩa (OPFS) thay vì Blob trong bộ nhớ; chưa làm.
- **Rừng:** như T031.
- **Chờ chủ dự án** (từ T030): lệch FR-1183 và cách đọc vế Tiết kiệm của SC-1182.
