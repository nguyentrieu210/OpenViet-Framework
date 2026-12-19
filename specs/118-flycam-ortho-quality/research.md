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
Bộ đo `tools/flycam/ortho_quality.py`, e2e `e2e/flycam.ortho.mjs` và số gốc của main 85178bb. Đo trên i7 ngày 19/12/2026.

### Cách đo (FR-1186)
1. **Chọn ảnh.** Ảnh có GPS, tiêu cự EXIF và `RelativeAltitude` trong XMP, gimbal lệch thẳng đứng ≤ 15°, điểm mặt đất dưới tâm ảnh nằm trên ô có dữ liệu của bình đồ. Xếp theo điểm xa nhất, bắt đầu từ ảnh gần trọng tâm. Khớp lần lượt đến khi đủ 12 ảnh.
   - Bộ helenenschacht: 166 ảnh gimbal −80°, 10 ảnh −45° (bị loại). Ảnh đặt lên bình đồ theo GPS, góc yaw và tỉ lệ độ cao / tiêu cự (4404 px, ô ảnh khoảng 1,14 cm).
2. **Khớp ảnh với bình đồ.** OpenCV ECC (`findTransformECC`, phép chiếu homography), từ thô đến mịn ở 0,4 / 0,2 / 0,1 m.
   - Lượt 1 trên cả vết ảnh. Lượt 2 ở 0,2 / 0,1 m chỉ quanh khối cửa sổ, vì ảnh nghiêng 10° trên cây cao không phẳng như một mặt.
   - Bỏ ảnh khi hệ số ECC < 0,5, hoặc tỉ lệ ở tâm lệch quá 0,8–1,25 lần tỉ lệ EXIF.
   - **Lệch so với FR-1186 bước 2 (khớp đặc trưng).** Trên bình đồ thử 20 ảnh, khớp đặc trưng hỏng: AKAZE 0/14 ảnh, ORB 0/14, SIFT có dẫn hướng GPS 3/14. ECC khớp 12/12, hệ số 0,75–0,93. Cỏ lặp lại làm đặc trưng khớp nhầm. ECC so cả mảng độ sáng nên bám được đường, cây và bóng.
   - Kiểm bằng mắt trên main: ảnh MAX_0045 chồng ô bàn cờ với bình đồ, mép đường và mốc sơn hồng liền nhau.
3. **Cửa sổ.** Mỗi ảnh 2 × 2 cửa sổ 256 × 256 ô quanh điểm tâm ảnh.
   - Dịch cục bộ bằng ECC tịnh tiến, thô đến mịn, tối đa 2 m.
   - Bỏ cửa sổ khi: dịch > 2 m, phần có dữ liệu < 50%, ra ngoài bình đồ hoặc ngoài ảnh.
4. **Độ nét tương đối.** Phương sai Laplace chia bình phương độ sáng trung bình, của bình đồ ở ô của nó, chia cho của ảnh.
   - Ảnh thu về cùng cỡ ô bằng INTER_AREA, đo trên lưới của chính ảnh, trong vết của cửa sổ. Nắn ảnh sang lưới bình đồ sẽ làm mờ ảnh và đẩy tỉ số lên (1,6–1,9 trên ảnh tổng hợp).
   - Bình đồ mịn hơn ảnh thì thu về ô của ảnh.
5. **Cửa sổ phẳng.** Tỉ lệ điểm Canny (50/150, sau Gauss σ = 1 ô) trên ảnh < 0,05.
6. **Mảng sai màu**, chỉ đếm trên cửa sổ phẳng:
   - Sắc độ r, g, b = RGB / (R + G + B) sau Gauss σ = 3 cm. Sắc độ của ảnh cân bằng theo trung vị cửa sổ.
   - Một ô là sai khi sắc độ bình đồ nằm ngoài mọi sắc độ của ảnh trong bán kính 0,5 m, quá 0,08.
   - Mở hình thái bán kính 5 cm. Vùng liền (8 hướng) ≥ 0,1 m² mới tính.
   - Ví dụ: cỏ (80, 110, 50) trên bê tông xám lệch 0,125.
7. **Bậc sáng đường nối.** Cần raster nhãn ảnh cùng lưới với bình đồ (`--labels`). Bậc sáng bình đồ hai bên đường nối, dải 0,2 m, trừ bậc mà ảnh cũng có. main không xuất nhãn nên chưa đo.

### Ngưỡng cố định
| Hằng | Giá trị | Ý nghĩa |
|---|---|---|
| WINDOW | 256 ô | cạnh cửa sổ |
| LEVELS | 0,4 / 0,2 / 0,1 m | các mức khớp |
| NADIR | 15° | lệch thẳng đứng tối đa |
| MIN_CC | 0,5 | hệ số ECC tối thiểu |
| MAX_SHIFT | 2 m | dịch cục bộ tối đa |
| MIN_VALID | 0,5 | phần cửa sổ có dữ liệu |
| EDGES | 0,05 | cửa sổ phẳng |
| TAU | 0,08 | lệch sắc độ |
| REACH | 0,5 m | dung sai vị trí khi so màu |
| MIN_PATCH | 0,1 m² | mảng nhỏ nhất |

Hiệu chỉnh trên bình đồ main Tiết kiệm:
- **EDGES.** Cửa sổ có đường hoặc cỏ cắt ngắn: 0,010–0,046. Cỏ cao và cây: 0,054–0,30.
- **REACH và TAU.** Đo thử trên mọi cửa sổ (coi tất cả là phẳng):
  - Cách đầu (màu chia độ sáng làm mượt 1 m, ngưỡng 0,2, so từng ô): cửa sổ cỏ và cây ra 1,5–20 m² "sai", chỉ vì cỏ và tán cây lệch vài chục cm.
  - Sắc độ, so từng ô: 0–4,4 m².
  - Thêm REACH 0,5 m: cửa sổ cỏ và cây gần như 0, tối đa 0,7 m² ở vật trắng nhỏ hoặc mép đường. Mảng cỏ trên đường vẫn được đếm.
- **Mảng nằm sát mép đường** (trong 0,5 m của cỏ thật) không được đếm. Số đo vì vậy là cận dưới.

`--like base.json` dùng lại ảnh, cửa sổ (tâm theo tọa độ bản đồ, cạnh theo mét), cờ phẳng và ảnh cắt của lần đo gốc. Cửa sổ đã bỏ ở lần gốc cũng bỏ ở lần so. Nhờ đó main, nhánh và Agisoft được so trên cùng mặt đất, kể cả khi cỡ ô khác nhau. Cùng đầu vào cho cùng JSON.

### Kiểm thử tổng hợp (`tools/flycam/test_ortho_quality.py`, 6 ca, đạt trên i7)
- **Cảnh 30 m ở 1 cm.** Năm ảnh nadir xoay 0–12°, có EXIF và XMP như máy bay thật, bình đồ 2 cm.
- **Dịch bình đồ 0,37 m:** cùng số cửa sổ, độ nét lệch ≤ 0,1, không mảng sai. Chạy lại ra JSON giống hệt.
- **Làm mờ σ = 1,5 ô:** độ nét < 0,5 lần bản gốc.
- **Cấy 1 m² cỏ lên mặt đường:** đo được 1,0 ± 0,12 m². Cửa sổ và cờ phẳng giống lần gốc.
- **Ô vuông 1 m², 0,25 m² và 0,04 m²:** 2 mảng, 1,25 ± 0,15 m². Đổi độ sáng 10% ra 0 m².
- **Bậc sáng:** đường nối +12 đo được 12 ± 1, và cạnh thật mà ảnh cũng thấy không tính là bậc.

### e2e (`e2e/flycam.ortho.mjs`)
Lệnh: `node e2e/flycam.ortho.mjs <dist> <thư mục ảnh> <thư mục ra> <low|high> [số lần=3] [like.json]`. Chạy qua `flock /dev/shm/ov118-heavy.lock nice -n 10 withchrome`.
- **Nạp ảnh** qua ô "Thư mục ảnh" của trang (`setInputFiles` thư mục). Trang đọc ảnh tại chỗ, không chép vào OPFS: chép 2,4 GB vào OPFS sẽ nhân đôi RAM của `/dev/shm` trên i7. Ảnh phải là tệp thật, Playwright bỏ qua liên kết mềm.
- **Tắt "Tự lưu trên máy"**, để Căn ảnh, điểm dày và DEM ở lại trong trang. Chạy tự động một lần, chất lượng mặc định.
- **Tạo Ortho… chạy lại 3 lần.** Mỗi lần ghi thời gian bước ortho, RSS đỉnh của tiến trình trang (VmHWM, đặt lại qua `clear_refs` trước mỗi lần), tải 1 phút, `orthoGrid`, `config`, ortho.tif và report.json. Sau đó gọi ortho_quality.py.
- **Hai cấu hình**, dùng chế độ Tùy chỉnh vì các mức sẵn có lấy luồng và RAM theo máy:
  - low = 960 px, 2 luồng, 2 GiB, ô 480.
  - high = 1800 px, 8 luồng, 8 GiB, ô 768, như SPEC 116.
  - colmap-wasm `defaultWorkers()` chặn ở 6, nên báo cáo high ghi 6 luồng, 8192 MiB.
- **Chất lượng mặc định của trang web mới trên main** là `standard` (Điểm dày 1800 px, Nguồn Ortho 3200 px, không vào nhánh lấy màu cũ). Lượt phản hồi (960 / 960 / 960 px, 6,6 cm) dùng `original`. Trên giao diện main không chọn lại được Điểm dày "Theo ảnh đã căn": tùy chọn này chỉ hiện khi đang là 0. Chưa kiểm vì sao lượt của người dùng ra `original`, có thể bản live cũ hơn d20677d hoặc dự án mang hồ sơ cũ.

### Số gốc main 85178bb
Chạy liền nhau, mỗi cấu hình một lượt e2e.

| | Tiết kiệm (2 luồng, 2048 MiB) | 8 luồng yêu cầu (chạy 6), 8192 MiB |
|---|---|---|
| Cạnh ảnh: Căn ảnh / Điểm dày / Nguồn Ortho | 960 / 1800 / 3200 px | 1800 / 1800 / 3200 px |
| DEM | 3967 × 4646, 3,32 cm, phủ 45,2% | 3671 × 4392, 3,52 cm, phủ 46,8% |
| Ortho | 5047 × 5911, **2,61 cm/px** | 6335 × 7579, **2,04 cm/px** |
| Chuỗi đầy đủ | 377,8 s: tìm điểm 121,5, ghép 41,1, căn 54,3, điểm dày 114,5, DEM 7,9, ortho 37,9. RSS đỉnh 4016 MiB | 362,2 s: 196,7 / 24,5 / 37,0 / 62,6 / 7,8 / 32,7. RSS đỉnh 4833 MiB |
| Tạo Ortho lại, 3 lần | 38,31 / 37,82 / 37,75 s, **trung vị 37,8 s**. Tải 1,93 / 1,77 / 1,95 | 32,83 / 32,42 / 29,35 s, **trung vị 32,4 s**. Tải 6,37 / 3,26 / 4,23 |
| RSS đỉnh trang khi Tạo Ortho | 1258 / 1260 / 1261 MiB | 1841 / 1904 / 1892 MiB |
| ortho.tif | 168.564.752 byte, 3 lần giống từng byte | 267.658.208 byte, 3 lần giống từng byte |
| ortho_quality | 12 ảnh, 39 cửa sổ (bỏ 9). Độ nét trung vị **1,22**. 5 cửa sổ phẳng, **18,85 m²**, 33 mảng | 12 ảnh, 41 cửa sổ (bỏ 7). Độ nét trung vị **1,05**. 2 cửa sổ phẳng, **0,84 m²**, 4 mảng |

Ghi chú về tải và số mảng:
- Tải cao ở cấu hình 8 luồng do việc nhẹ của cụm khác và lần đo offline của cụm này (nice 19, 1 luồng) chạy cùng lúc. Không có lượt trình duyệt nặng nào khác.
- Cửa sổ phẳng ở Tiết kiệm: 3 cửa sổ trên đường (10,23, 0,68 và 7,72 m²), 2 trên đường hoặc cỏ cắt (0,22 và 0 m²). Ở 8 luồng, ảnh được chọn khác, chỉ 2 cửa sổ phẳng nên số mảng ít.

**Độ nét > 1 trên main.** Trên các cửa sổ có đường, độ nét là 2,2–4,4. Đây là năng lượng tần số cao của mảng cỏ, của ô vuông ghép ảnh và của cách lấy mẫu không lọc, không phải chi tiết thật. Hệ quả cho SC-1182:
- Vế "≥ 2 lần main ở Tiết kiệm" cần độ nét ≥ 2,44, trong khi bình đồ đúng với ảnh cho khoảng 1.
- SC này viết theo lượt phản hồi 6,6 cm, nhưng main với chất lượng mặc định đã ra 2,6 cm.
- Cần quyết định lại cách so. Ví dụ: đo main ở cùng cỡ ô với nhánh, hoặc dùng ngưỡng ≥ 0,8 như cấu hình 8 luồng.
- Bộ đo không tự đổi SC.

### Ảnh cắt đoạn đường có xe (SC-1183)
Tâm (610848,0; 5277714,0) EPSG:32633, cạnh 16 m. Tên trong JSON là `road-car`.
- **Cả hai cấu hình main:**
  - Mặt đường bê tông phủ mảng cỏ khoảng một phần ba.
  - Mảnh tối của xe vương ra mặt đường cạnh xe.
  - Cỏ phía trên bên trái có ô vuông lệch màu ở chỗ ghép ảnh.
  - Mép thân xe răng cưa.
- **Ảnh gốc MAX_0045 ở cùng chỗ:** mặt đường sạch, có vết nứt dọc.

### Tệp kết quả (RAM của i7, mất khi khởi động lại)
- `/dev/shm/ov118-do/main-low/`:
  - `low-quality.json`: gốc để so `--like` ở Tiết kiệm.
  - `low-crops/`: road-car và một cửa sổ mỗi ảnh.
  - `low.json`: thời gian, RSS và cấu hình 3 lần.
  - `low-full.json`, `low-1.tif`.
- `/dev/shm/ov118-do/main-high/`: tương tự với `high-…`.
- **Cụm sau đo nhánh:**
  - Chạy bộ đo trên một bình đồ: `python tools/flycam/ortho_quality.py <ortho.tif> /dev/shm/helenenschacht/images --out b.json --like /dev/shm/ov118-do/main-low/low-quality.json --crops <thư mục>`.
  - Hoặc chạy e2e: `node e2e/flycam.ortho.mjs <dist> /dev/shm/helenenschacht/images <ra> low 3 /dev/shm/ov118-do/main-low/low-quality.json`.

## 3. Cụm mau
(chưa làm)

## 4. Cụm ghep
(chưa làm)
