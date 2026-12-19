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
   - Tiêu cự theo điểm ảnh lấy từ FocalLength và FocalPlaneXResolution, đơn vị inch, cm, mm hoặc µm. Thiếu thẻ đơn vị thì tính là inch, như EXIF quy định. Đơn vị 1 (không có độ dài), đơn vị lạ, hoặc thiếu một trong hai thẻ đó thì dùng tiêu cự tương đương 35 mm.
     - FocalPlaneXResolution là của cảm biến. Ảnh thu nhỏ mà giữ EXIF thì tiêu cự nhân thêm bề rộng ảnh / PixelXDimension (nếu có thẻ này). Bộ helenenschacht có PixelXDimension 5472, bằng bề rộng ảnh, nên số đo không đổi.
   - Bỏ ảnh có độ cao hoặc tiêu cự ≤ 0, và ảnh Pillow hoặc OpenCV không đọc được (tệp rỗng, cụt hay không phải ảnh). Chỉ ảnh đó bị bỏ, lượt đo vẫn chạy tiếp.
   - Thẻ GPS hoặc tiêu cự hỏng (thiếu phần, sai kiểu, chia cho 0) thì bỏ ảnh với lý do `bad EXIF`, không dừng lượt đo.
   - Khối Exif không phải TIFF, hoặc cụt ngay ở phần đầu, cũng ra `bad EXIF`. Ở JPEG có mật độ JFIF, Pillow chỉ đọc khối này khi gọi `getexif()`, và khi đó ném SyntaxError hay struct.error (T015).
   - **Từng ảnh là một ranh giới lỗi (T019).** Mọi ngoại lệ (Exception, không phải BaseException) khi đọc một ảnh, hay khi khớp và đo cửa sổ của nó, chỉ làm bỏ ảnh đó, với lý do kèm tên lỗi: `photo unreadable: <lỗi>` hay `measurement failed: <lỗi>`. Ví dụ: tệp rỗng ra UnidentifiedImageError, tệp cụt ra OSError, ảnh có khung khai 20000 × 20000 ra DecompressionBombError.
     - Cách này thay cho danh sách except ngày càng dài. Lỗi khi đọc khối Exif vẫn ra `bad EXIF`.
     - Một lỗi trong mã của chính bộ đo vì vậy hiện thành ảnh bị bỏ có tên lỗi, không dừng lượt đo. `summary.photos_failed` đếm số ảnh bị bỏ vì không đọc được hay đo hỏng. e2e vẫn báo lỗi khi không còn cửa sổ nào, và khi có `like.json` thì cửa sổ gốc của ảnh hỏng vào `missing`.
     - Trước T019, một ảnh khai trên khoảng 179 Mpx làm dừng cả lượt đo.
   - **Tham số dòng lệnh được kiểm trước khi đo (T019).** Bình đồ, `--labels` và `--like` phải là tệp có thật, thư mục ảnh phải là thư mục. `--out` phải là tệp nằm trong thư mục có thật. `--crops`, nếu đã có, phải là thư mục. `--n` phải ≥ 1.
     - `--crop` phải đúng 4 phần `NAME,X,Y,SIDE_M`. Tên chỉ gồm chữ, số, `_` hay `-` (vì nó là tên tệp png) và không trùng. X, Y hữu hạn, SIDE_M > 0.
     - Sai thì dừng với mã 2 trước khi đọc ảnh. Trước T019, `--crop` 3 phần làm lượt đo dừng ở cuối mà không ghi JSON, còn `--crop` từ 5 phần thì phần thừa bị bỏ lặng lẽ.
   - Ô có dữ liệu theo mặt nạ của cả bình đồ: kênh alpha, hoặc ô có ít nhất một kênh khác nodata. Vì vậy bình đồ RGB nodata 0 (Agisoft, GDAL) vẫn giữ các ô có kênh đỏ bằng 0.
2. **Khớp ảnh với bình đồ.** OpenCV ECC (`findTransformECC`, phép chiếu homography), từ thô đến mịn ở 0,4 / 0,2 / 0,1 m.
   - Lượt 1 trên cả vết ảnh. Lượt 2 ở 0,2 / 0,1 m chỉ quanh khối cửa sổ, vì ảnh nghiêng 10° trên cây cao không phẳng như một mặt.
   - Bỏ ảnh khi hệ số ECC < 0,5, hoặc tỉ lệ ở tâm lệch quá 0,8–1,25 lần tỉ lệ EXIF.
   - **Lệch so với FR-1186 bước 2 (khớp đặc trưng).** Trên bình đồ thử 20 ảnh, khớp đặc trưng hỏng: AKAZE 0/14 ảnh, ORB 0/14, SIFT có dẫn hướng GPS 3/14. ECC khớp 12/12, hệ số 0,75–0,93. Cỏ lặp lại làm đặc trưng khớp nhầm. ECC so cả mảng độ sáng nên bám được đường, cây và bóng.
   - Kiểm bằng mắt trên main: ảnh MAX_0045 chồng ô bàn cờ với bình đồ, mép đường và mốc sơn hồng liền nhau.
3. **Cửa sổ.** Mỗi ảnh 2 × 2 cửa sổ 256 × 256 ô quanh điểm tâm ảnh.
   - Dịch cục bộ bằng ECC tịnh tiến, thô đến mịn, tối đa 2 m. Mức thô nào ECC không hội tụ thì giữ điểm xuất phát cũ. Mức cuối (ô bình đồ) phải hội tụ, nếu không cửa sổ bị bỏ với lý do `local shift did not converge`. Trước T014, ECC hỏng trả lại lặng lẽ điểm xuất phát, và cửa sổ được đo trên phép chiếu chung mà không ai kiểm.
   - Bỏ cửa sổ khi: dịch > 2 m, phần có dữ liệu < 50% (kiểm trước khi dịch, vì ECC hỏng trên cửa sổ gần trống), ra ngoài bình đồ hoặc ngoài ảnh.
   - **Không đặt sàn cho hệ số ECC cục bộ** (người duyệt đề xuất MIN_CC). Trên main, cửa sổ cỏ và cây đặt đúng chỗ chỉ ra ncc 0,01–0,26 (trung vị 0,20 ở Tiết kiệm, 0,17 ở 8 luồng), cửa sổ phẳng 0,37–0,86. Cửa sổ phẳng có ncc thấp nhất lại là cửa sổ nhiều mảng sai nhất (0,462 với 7,72 m² ở Tiết kiệm, 0,374 với 0,84 m² ở 8 luồng), vì mảng cỏ trên đường làm bình đồ khác ảnh. Sàn 0,5 sẽ bỏ phần lớn cửa sổ và giấu đúng chỗ tệ nhất. Còn hở: ECC hội tụ vào chỗ sai 0,5–2 m thì không bị bắt.
   - Cũng bỏ, với lý do `sharpness support`, khi không còn chỗ đo độ nét: sau khi trừ viền LoG không còn ô có dữ liệu, bình đồ đen, hoặc không có vân (ở một bên, phương sai LoG hay phương sai dải đo độ tương phản ≤ 1e-6). JSON không chứa NaN.
   - Ảnh cắt (`--crop`, một cửa sổ mỗi ảnh) nằm hẳn ngoài bình đồ được ghi `skipped: outside the ortho`, không có png.
   - **Ảnh cắt không ghi được (T018)** được ghi `skipped: write failed`, không có png và px. `cv2.imwrite` trả False chứ không báo lỗi khi đĩa đầy, thư mục không ghi được, hay đường dẫn có dấu trên Windows. Trước T018, JSON vẫn ghi đường dẫn png không có thật, và bằng chứng ảnh cắt của SC-1183 mất mà không ai hay.
   - Thư mục `--crops` được tạo trước khi đo. Tạo không được thì bộ đo dừng ngay, không phải sau vài phút đo rồi mới mất cả lượt như trước T018.
4. **Độ nét tương đối.** Phương sai của Laplace của Gauss (LoG) của bình đồ, chia cho a² lần phương sai LoG của ảnh.
   - a là độ tương phản của bình đồ so với ảnh: tỉ số độ lệch chuẩn độ xám của hai bên trong dải giữa làm mượt Gauss 2σ và 3σ. Đo trên lưới bình đồ, ở các ô cả hai bên có dữ liệu (tích chập chuẩn hóa theo mặt nạ).
   - Hệ số nhân và độ lệch sáng triệt tiêu qua a. Dải nằm trên σ của LoG nên làm mờ cỡ σ đổi nó ít. Dải nằm dưới 4σ nên tương phản tần thấp (san bậc đường nối, cân màu) gần như không đổi nó.
   - Phương sai LoG tính trên các ô có dữ liệu sau khi trừ viền.
   - **Vì sao đổi lần nữa (T015, nhận xét PR #91).**
     - Bản T014 chia phương sai LoG cho phương sai độ sáng làm mượt 4σ của chính mỗi bên. Bình đồ mất tương phản tần thấp vì vậy đọc thành nét hơn.
     - Thử: lấy bản Lanczos hoàn hảo của MAX_0045 rồi bỏ nửa độ lệch của phần làm mượt 4σ. Bộ đo T014 ra 3,93 lần bản chưa đổi ở λ 0,98 và 3,90 lần ở λ 0,44. Bộ đo T015 ra 1,11 và 1,16 lần.
     - Bản T011–T013 chia bình phương độ sáng trung bình: không bỏ được độ lệch sáng (+20 mức xám ra 0,73 lần).
   - **Không dùng đúng cách người duyệt đề xuất** (khớp o ≈ a·p + b bằng bình phương nhỏ nhất trên độ xám làm mượt 4σ). Ở ca bỏ nửa tần thấp, a vẫn khoảng 0,5, nên độ nét vẫn ra 3,90–3,93 lần. Khớp bình phương nhỏ nhất trong một dải giữa thì hệ số góc nhỏ đi khi hai bên lệch nhau 1 ô (độ nét tăng 7–16%). Tỉ số độ lệch không phụ thuộc vị trí.
   - **Chọn dải.** Dải gần LoG thì mất độ nhạy với làm mờ, dải rộng xuống 4σ thì giữ lại một phần tần thấp đã bỏ:

     | Dải | Bỏ nửa tần thấp 4σ: MAX_0045 λ 0,44 / cảnh tổng hợp | Làm mờ 1 / 2 ô (cửa sổ) | Làm mờ 1,5 ô (Pipeline) |
     |---|---|---|---|
     | 1,5σ–3σ | 1,10 / 1,14 | 0,53 / 0,18 | 0,500 |
     | **2σ–3σ** | **1,16 / 1,19** | **0,49 / 0,14** | **0,473** |
     | 2σ–3,5σ | 1,21 / 1,24 | 0,48 / 0,13 | 0,459 |
     | 2σ–4σ | 1,26 / 1,29 | 0,47 / 0,12 | 0,448 |
     | 2,5σ–4σ | 1,34 / 1,37 | 0,45 / 0,11 | 0,436 |
     | T014 | 3,90 / 3,31 | 0,40 / 0,07 | 0,379 |

     Ca Pipeline "làm mờ 1,5 ô dưới 0,5 lần" (T011) chỉ còn đạt từ dải 2σ trở đi. Dải 2σ–3σ giữ ca đó với 5% dư, và là dải đọc ca bỏ nửa tần thấp gần bản gốc nhất trong các dải đó.
   - Một LoG chung theo mét: σ = 1,5 lần ô thô hơn trong hai ô (điểm ảnh gốc, ô bình đồ). Gọi λ là số ô bình đồ trên một điểm ảnh. Bên bình đồ dùng σ = 1,5 · max(1, λ) ô, bên ảnh dùng σ/λ điểm ảnh.
   - Mỗi bên tính trên lưới của chính nó, không thu nhỏ, không nắn ảnh. Nhân LoG lấy mẫu từ công thức và nhân σ², nên cùng một mặt đất cho cùng số trên mọi lưới.
   - Chỉ tính trên phần cửa sổ mà bình đồ có dữ liệu: mặt nạ có dữ liệu được chiếu ngược vào ảnh gốc đủ cỡ.
   - **Vì sao đổi (nhận xét PR #91).** Bản đầu thu bên mịn hơn về ô của bên kia bằng INTER_AREA. Ở tỉ lệ gần 1:1, INTER_AREA làm mờ mạnh, trừ khi tỉ lệ là số nguyên. Vì vậy tỉ số nhảy khoảng 3 lần ở λ = 1, đúng cỡ ô Cao mà FR-1181 nhắm tới.
   - Thử lại cách của người duyệt: cắt 1600 px giữa ảnh MAX_0045, dựng "bình đồ" bằng cách nội suy lại chính ảnh đó sang ô λ, rồi đo:

     | Cách nội suy | Bộ đo | λ = 0,44 | 0,95 | 0,98 | 1,02 | 1,05 | 1,5 |
     |---|---|---|---|---|---|---|---|
     | Song tuyến | cũ | 1,95 | 1,04 | 1,02 | 0,32 | 0,32 | 0,36 |
     | | mới | 1,03 | 0,85 | 0,85 | 0,84 | 0,84 | 0,83 |
     | Lanczos | cũ | 2,70 | 1,85 | 1,80 | 0,48 | 0,48 | 0,60 |
     | | mới | 1,15 | 0,99 | 0,99 | 0,99 | 0,99 | 0,99 |
     | INTER_AREA | cũ | 1,00 | 1,00 | 1,00 | 0,33 | 0,34 | 0,61 |
     | | mới | 0,89 | 0,85 | 0,84 | 0,84 | 0,85 | 0,90 |

     Hàng "mới" đo bằng bộ đo T011. Bộ đo T014 ra đúng các số đó đến hai chữ số, vì nội suy lại chính ảnh không đổi độ sáng trung bình hay phương sai độ sáng làm mượt. Bộ đo T015 đo a so với ảnh nắn về lưới bình đồ, nên có lệch nhỏ:

     | Cách nội suy | λ = 0,44 | 0,95 | 0,98 | 1,02 | 1,05 | 1,5 |
     |---|---|---|---|---|---|---|
     | Song tuyến, T015 | 1,00 | 0,85 | 0,85 | 0,87 | 0,87 | 0,86 |
     | Lanczos, T015 | 1,08 | 0,96 | 0,96 | 0,99 | 0,99 | 0,99 |
     | INTER_AREA, T015 | 0,89 | 0,85 | 0,84 | 0,87 | 0,88 | 0,92 |

   - Cách thu nhỏ cả hai về cùng một ô thô hơn hai lần cũng chưa đủ: ở cảnh tổng hợp vẫn ra 0,98 ở λ = 0,97 và 0,52 ở λ = 1,03, vì bên nào được thu đúng 2:1 sẽ nét hơn bên thu 2,06:1.
   - **Chọn σ = 1,5.** Nhân của σ không đổi một ngưỡng nào của SC. Trên cảnh tổng hợp, đo với mẫu số của T011 (bình phương độ sáng trung bình):
     - với σ = 1, bình đồ song tuyến hoàn hảo chỉ đạt 0,73–0,76, dưới ngưỡng 0,8 của SC-1182;
     - với σ = 2, ca kiểm "làm mờ σ = 1,5 ô hạ độ nét dưới 0,5 lần" không đạt (0,53);
     - với σ = 1,5: song tuyến ra 0,88–0,90 ở λ 0,95–1,05, Lanczos 0,98–1,0, làm mờ còn 0,375 lần.
     - Với mẫu số của T014, σ = 1,5: song tuyến ra 0,891 và 0,902 ở λ 0,97 và 1,03, làm mờ còn 0,379 lần.
     - Với cách so của T015 (dải 2σ–3σ), σ = 1,5: song tuyến ra 0,892 và 0,895 ở λ 0,97 và 1,03, làm mờ còn 0,473 lần.
5. **Cửa sổ phẳng.** Tỉ lệ điểm Canny (50/150, sau Gauss σ = 1 ô) trên ảnh < 0,05.
6. **Mảng sai màu**, chỉ đếm trên cửa sổ phẳng:
   - Sắc độ r, g, b = RGB / (R + G + B) sau Gauss σ = 3 cm. Sắc độ của ảnh cân bằng theo trung vị cửa sổ.
   - Một ô là sai khi sắc độ bình đồ cách mọi ô có dữ liệu của ảnh trong hình tròn bán kính 0,5 m quá 0,08, theo kênh lệch nhiều nhất. Tìm từ ô gần ra xa, ô nào đã gặp màu khớp thì thôi tìm, nên chạy nhanh: phần lớn ô khớp ngay.
   - **Trước T014** bộ đo so với hộp min–max từng kênh trong bán kính 0,5 m (`cv2.dilate`/`erode`). Màu nằm trong hộp mà không có ở ảnh thì lọt: cỏ giữa hai vạch sơn khác màu trên đường xám không được đếm.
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
| SIGMA | 1,5 | σ của LoG, theo ô thô hơn |
| METHOD | 4 | số hiệu cách đo, tăng khi một thay đổi làm số đo khác (2 từ T014, 3 từ T015, 4 từ T041) |

Hiệu chỉnh trên bình đồ main Tiết kiệm:
- **EDGES.** Cửa sổ có đường hoặc cỏ cắt ngắn: 0,010–0,046. Cỏ cao và cây: 0,054–0,30.
- **REACH và TAU.** Đo thử trên mọi cửa sổ (coi tất cả là phẳng), với phép so hộp min–max của bản trước T014:
  - Cách đầu (màu chia độ sáng làm mượt 1 m, ngưỡng 0,2, so từng ô): cửa sổ cỏ và cây ra 1,5–20 m² "sai", chỉ vì cỏ và tán cây lệch vài chục cm.
  - Sắc độ, so từng ô: 0–4,4 m².
  - Thêm REACH 0,5 m: cửa sổ cỏ và cây gần như 0, tối đa 0,7 m² ở vật trắng nhỏ hoặc mép đường. Mảng cỏ trên đường vẫn được đếm.
- **Mảng nằm sát mép đường** (trong 0,5 m của cỏ thật) không được đếm. Số đo vì vậy là cận dưới.

`--like base.json` dùng lại ảnh, cửa sổ (tâm theo tọa độ bản đồ, cạnh theo mét), cờ phẳng và ảnh cắt của lần đo gốc. Cửa sổ đã bỏ ở lần gốc cũng bỏ ở lần so. Nhờ đó main, nhánh và Agisoft được so trên cùng mặt đất, kể cả khi cỡ ô khác nhau. Cùng đầu vào cho cùng JSON.
- **Cửa sổ mất.** Cửa sổ lần gốc đo được mà lần này bỏ (lệch cục bộ, thiếu dữ liệu, mép ảnh, ảnh không khớp) nằm trong `summary.missing`, kèm lý do.
  - `summary.base` là lần gốc cộng lại chỉ trên các cửa sổ cả hai lần đều đo. SC-1182 và SC-1183 so `summary` với `summary.base`, không so với tóm tắt cũ của tệp gốc.
  - e2e báo lỗi khi `missing` khác rỗng.
  - Trước đây, một cửa sổ phẳng bị bỏ ở lần so thì lặng lẽ rơi khỏi tổng. Ví dụ ở cảnh tổng hợp: bình đồ có mảng cỏ 1 m², phần còn lại của cửa sổ để trống, ra 0 m², tức "giảm 100%".
  - **Cửa sổ phẳng mất dữ liệu (T014).** Mảng chỉ đếm trên ô có dữ liệu của lần này. Cửa sổ phẳng vẫn đủ 50% dữ liệu nhưng mất ít nhất MIN_PATCH (0,1 m²) ô có dữ liệu so với lần gốc cũng vào `missing`, lý do `coverage x, base y`. Có thể có mảng ở chỗ để trống đó.
  - Đây là so tỉ lệ phủ, không so từng ô: bình đồ dời chỗ trống sang chỗ khác mà giữ nguyên tỉ lệ thì không bị bắt. Lần gốc vì vậy lưu thêm `coverage` của mỗi cửa sổ.
- **Hệ tọa độ.** Bình đồ phải ở hệ phẳng, đơn vị là mét thật trên mặt đất. Hệ địa lý (EPSG:4326) hoặc khác hệ của bản gốc thì bộ đo dừng và báo lý do: tâm cửa sổ theo mét của bản gốc được dùng nguyên. Bình đồ Agisoft cần xuất ở EPSG:32633.
  - **Web Mercator (T017).** EPSG:3857 là hệ phẳng đơn vị mét, nhưng một mét của nó chỉ bằng cos(vĩ độ) mét trên mặt đất: 0,67 m ở helenenschacht (47,6° B), 0,96 m ở 15° B. Ô, cạnh cửa sổ, MAX_SHIFT, REACH, MIN_PATCH và độ mờ 3 cm vì vậy đều sai tỉ lệ. Theo lượt nhận xét thứ sáu của PR #91: ở 47,6° B mọi ảnh ra "scale off", lượt đo ra 0 cửa sổ mà không báo gì về hệ tọa độ. Ở 15° B lượt đo chạy êm, diện tích mảng lớn hơn 7–8% (1 / (0,966 × 0,960)).
  - Vì vậy bộ đo còn đo tỉ lệ ở tâm bình đồ. Nó lấy bước 100 m về đông và về bắc, chiếu sang phép chiếu phương vị đều khoảng cách WGS84 đặt tâm tại đó, nên độ dài ra là độ dài trắc địa. Lệch quá 1% thì dừng với cùng thông báo hệ tọa độ.
  - Đo được: `low-1.tif` của main ở UTM 33N là 1,00025. UTM 48N ở rìa múi là 0,9993, VN-2000 TM3 là 1,0001. EPSG:3857 là 0,675 ở 47,6° B, 0,960 ở 15° B, 0,990 theo hướng bắc ở 5° B, nên bị từ chối trên cả Việt Nam.
  - Không dùng pyproj, vì nó không có trong `requirements.txt`. Phép chiếu đi qua PROJ của rasterio.
- **Kiểu dữ liệu và lưới (T040, thu hẹp ở T041).** Bình đồ phải là RGB(A) 8 bit: ít nhất 3 kênh, kênh nào cũng uint8. Kiểu khác thì bộ đo dừng và chỉ cách đổi.
  - Bình đồ Agisoft xuất từ ảnh 16 bit (SC-1187) cần đổi trước: `gdal_translate -ot Byte -scale <min> <max> 0 255 in.tif out8.tif`, với `<min> <max>` là khoảng giá trị của bình đồ (`gdalinfo -stats`), hoặc xuất RGB 8 bit từ Agisoft.
  - T040 có nhận uint16 và float 0–1. Lượt nhận xét thứ mười của PR #91 tìm ra ba chỗ hỏng: kênh alpha float bị bỏ qua (GDAL chỉ lập mặt nạ alpha cho Byte và UInt16), float có NaN mà không khai nodata bị từ chối, uint16 chứa 0–255 bị đọc thành 0–1 mà không báo. Khoảng giá trị của bình đồ 16 bit hay float do bên xuất chọn, bộ đo không biết được. Vì vậy T041 bỏ phép nhân uint16, phép nhân float, xử lý NaN và mẫu kiểm khoảng float, thay vì vá từng ca.
  - Dưới 3 kênh, ô không vuông hay không hướng bắc lên trên: bộ đo dừng và nêu lý do. Cửa sổ vuông theo ô, và phép đặt ảnh ban đầu coi phía bắc ở trên.
  - Ảnh chụp luôn đọc ra 8 bit: OpenCV với IMREAD_COLOR mà không có IMREAD_ANYDEPTH đổi về 8 bit, kể cả png 16 bit (đã thử).
- **Ô không có dữ liệu (T041).** read() đặt RGB về 0 ở mọi ô ngoài mặt nạ. Trước đó, ô nodata giữ giá trị thô (255 chẳng hạn), ô alpha 0 giữ màu nằm dưới nó, và các phép làm mượt kéo giá trị ấy sang ô có dữ liệu bên cạnh.
  - Số 0 giữ nguyên sắc độ của ô mà nó được làm mượt cùng (chỉ làm tối, không làm nhạt), nên một lỗ không làm phai mảng cỏ cạnh nó.
  - shift() thu nhỏ bình đồ bằng INTER_AREA ở các mức thô, nên số 0 của lỗ vẫn lẫn vào ô bên cạnh, và ECC bám theo mép lỗ. Mặt nạ ở mức thô nay chỉ giữ ô thu từ toàn ô có dữ liệu. Chỉ đặt về 0 thì chưa đủ: cửa sổ có cỏ trên đường cạnh các lỗ vẫn mất vì `local shift 4.08 m`.
  - Phép đọc trung bình của GDAL trong register() vốn đã bỏ ô nodata và ô alpha 0 (đã thử: ô 2 × 2 có một ô nodata 255 ra 200, không phải 213).
  - Cách đo đổi ở cửa sổ có lỗ, nên METHOD lên 4.
- **Đường dẫn trên Windows (T040).** cv2.imread và cv2.imwrite không mở được đường dẫn có dấu theo bảng mã ANSI.
  - Bộ đo nay đọc ảnh bằng `np.fromfile` rồi `cv2.imdecode`. Ảnh cắt được mã bằng `cv2.imencode`, rồi ghi bằng `Path.write_bytes`. Ghi không được (OSError, kể cả đĩa đầy) vẫn ra `write failed`.
  - JSON đọc và ghi bằng UTF-8.
  - Tên `--crop` so trùng không phân biệt hoa thường, vì Road.png và road.png là một tệp trên Windows. Tên `window-…` dành cho ảnh cắt của các cửa sổ.
  - Chưa chạy trên Windows: ca thử với thư mục "Ảnh" trên Linux chỉ kiểm đường đọc ghi mới.
- **GPS hỏng (T040).** Vĩ độ ngoài ±90° hay kinh độ ngoài ±180°, kể cả NaN, ra `bad GPS`. PROJ của rasterio 1.4 ném CPLE_AppDefinedError với vĩ độ 200 hay 95, và ra inf với vĩ độ NaN.
  - Chỗ đặt ảnh lên bình đồ trong pick() nay cũng nằm trong ranh giới lỗi của từng ảnh. Ở đó PROJ ném lỗi thì ra `bad GPS: <lỗi>`, ra số không hữu hạn thì ra `bad GPS: not finite`. Trước T040, một ảnh có vĩ độ 200 làm dừng cả lượt đo.
- **Từng ảnh cắt (T040).** Một ảnh cắt không đọc được phần bình đồ của nó ra `crop failed: <lỗi>`, lượt đo vẫn chạy tiếp và vẫn ghi JSON.
- **Tên ảnh cắt của bản gốc (T042).** Với `--like`, tên ảnh cắt trong tệp gốc thành tên tệp png trong `--crops`, như tên `--crop`, nên nay theo cùng quy tắc (`CROP_NAME`, chỉ chữ, số, `_` và `-`). Bộ đo kiểm trước khi đo ảnh nào, sai thì từ chối tệp gốc.
  - Trước T042, tệp gốc có ảnh cắt tên `../../escaped` ghi `escaped.png` ra ngoài thư mục ảnh cắt.
  - Tên chỉ khác nhau ở chữ hoa, giữa các ảnh cắt của tệp gốc và các `--crop`, cũng bị từ chối.
  - `window-…` vẫn được phép ở đây, vì đó là ảnh cắt cửa sổ của chính tệp gốc.
  - Đã rà cả bộ đo: không còn chỗ nào khác dựng đường dẫn từ JSON gốc hay EXIF. Tên ảnh cắt cửa sổ lấy từ tên tệp ảnh có thật trong thư mục, và tên ảnh trong tệp gốc chỉ dùng để lọc các tệp ấy.
- **Tên ảnh cắt cửa sổ (T043).** Ảnh cắt của cửa sổ đầu của mỗi ảnh có tên `window-` cộng tên ảnh bỏ đuôi, với mọi ký tự ngoài chữ, số, `_` và `-` thay bằng `_`.
  - Hai tên làm sạch ra giống nhau (`IMG 0001` và `IMG_0001`), kể cả chỉ khác chữ hoa, thì tên sau theo thứ tự tên ảnh thêm `-2`, `-3`.
  - Tên chỉ đặt ở lần đo không có bản gốc. Lần `--like` dùng lại nguyên các ảnh cắt của tệp gốc (tên, tâm, cạnh), không đặt lại tên, nên mỗi tên ở với đúng ảnh của nó qua mọi lần.
  - Trước T043, tên lấy nguyên từ tên ảnh. Ảnh có dấu cách, dấu chấm, ngoặc hay dấu cộng (`IMG 0001.JPG`, `MAX_0045 (2).JPG`, `DJI_0001.v2.JPG`) cho tệp gốc mà lần `--like` sau bị quy tắc của T042 từ chối. Vì vậy lần 2 và 3 của e2e cùng lệnh dựng tệp gốc đều hỏng.
  - Với tên ảnh sạch (`MAX_0045.JPG`, `P0.JPG`), JSON và png giống hệt bản T042, cả khi có lẫn khi không có bản gốc.
- **Ngưỡng.** Bản gốc phải đo với đúng bộ ngưỡng hiện tại (kể cả SIGMA và METHOD), nếu không bộ đo dừng. Vì vậy các tệp gốc đo bằng bản đầu của bộ đo, hay bằng bộ đo trước T015, không dùng được nữa, và số gốc dưới đây đã đo lại.

### Kiểm thử tổng hợp (`tools/flycam/test_ortho_quality.py`, 34 ca, đạt trên i7)
- **Cảnh 30 m ở 1 cm.** Năm ảnh nadir xoay 0–12°, có EXIF và XMP như máy bay thật, bình đồ 2 cm.
- **Dịch bình đồ 0,37 m:** cùng số cửa sổ, độ nét lệch ≤ 0,1, không mảng sai. Chạy lại ra JSON giống hệt.
- **Làm mờ σ = 1,5 ô:** độ nét < 0,5 lần bản gốc (đo được 0,473 lần; T014 là 0,379, T011 là 0,375).
- **Bình đồ song tuyến ô 1,03 cm và 0,97 cm (λ 0,97 và 1,03):** độ nét lệch nhau ≤ 0,1 và cả hai > 0,8. Bộ đo cũ ra 1,004 và 0,141.
- **Ảnh đổi ở chỗ bình đồ để trống** (ô bàn cờ 8 cm trên ảnh P0, bình đồ trống 1,2 × 1,2 m quanh đó): độ nét cửa sổ lệch ≤ 2%. Bộ đo cũ ra 1,158 và 0,046.
- **Cửa sổ mất ở lần so:** bình đồ có mảng cỏ 1 m², phần còn lại của cửa sổ đó để trống. `missing` ghi đúng cửa sổ đó với lý do "coverage", và `summary.base` cộng trên cùng các cửa sổ. Bộ đo cũ không có `missing`.
- **Hệ tọa độ và ngưỡng:** bình đồ EPSG:4326, bản gốc EPSG:32632, hoặc bản gốc khác ngưỡng thì dừng. Bộ đo cũ chạy tiếp.
- **Web Mercator (T017):** cùng bình đồ nhỏ ghi ở EPSG:3857 tại 47,6° B thì dừng với thông báo hệ tọa độ. Bộ đo của T016 cho qua. Bản UTM của bình đồ đó qua được phép kiểm hệ tọa độ, chỉ dừng ở bản gốc khác hệ.
- **Cấy 1 m² cỏ lên mặt đường:** đo được 1,0 ± 0,12 m². Cửa sổ và cờ phẳng giống lần gốc.
- **Ô vuông 1 m², 0,25 m² và 0,04 m²:** 2 mảng, 1,25 ± 0,15 m². Đổi độ sáng 10% ra 0 m².
- **Bậc sáng:** đường nối +12 đo được 12 ± 1, và cạnh thật mà ảnh cũng thấy không tính là bậc.
- **Các ca của T012**, cả 6 ca đều hỏng trên bộ đo của T011:
  - **Tiêu cự theo đơn vị.** 2,4 mm ghi theo inch, cm, mm, µm, hoặc không có thẻ đơn vị, đều ra 1000 px. Đơn vị 1 thì dùng tiêu cự 35 mm, không có thì bỏ ảnh. Bộ đo cũ ra 39,4 px với đơn vị mm.
  - **Độ cao 0 hoặc âm, tiêu cự 0:** bỏ ảnh. Bộ đo cũ nhận ảnh có độ cao 0.
  - **Ảnh không đọc được, ảnh cao 0,1 mm** (thu còn 0 điểm ảnh ở mức khớp đầu): chỉ bỏ ảnh đó. Bộ đo cũ dừng hẳn.
  - **RGB nodata 0:** ô có kênh đỏ 0 là dữ liệu, ô 0 ở mọi kênh thì không. Bộ đo cũ chỉ thấy 1792 trong 3840 ô có dữ liệu.
  - **Bình đồ lốm đốm** (một ô trống trong mỗi 8 × 8 ô): cửa sổ bị bỏ với lý do `sharpness support`, JSON không có NaN. Bộ đo cũ ra NaN.
  - **Ảnh cắt nằm hẳn phía đông và phía bắc bình đồ:** ghi `outside the ortho`, không có png. Bộ đo cũ dừng với lỗi đọc của rasterio ở ảnh phía đông.
- **Ca của T013. Tệp .JPG rỗng, hoặc cụt sau 100 byte, nằm trong thư mục ảnh:** hai tệp đó ghi `photo unreadable`, 5 ảnh còn lại vẫn được đo. Bộ đo của T012 dừng với `PIL.UnidentifiedImageError` và không ghi JSON.
- **Các ca của T014**, cả 6 ca đều hỏng trên bộ đo của T013:
  - **EXIF hỏng** (vĩ độ chỉ có 2 phần, FocalLength là bộ số): ghi `bad EXIF`. Bộ đo cũ dừng với IndexError.
  - **Ảnh thu nhỏ giữ EXIF** (PixelXDimension gấp đôi bề rộng ảnh): tiêu cự 500 px thay vì 1000 px.
  - **Cỏ giữa hai vạch sơn** (xanh ngọc và cam trên đường xám, cỏ 0,5 m² ở giữa): 1 mảng, 0,5 ± 0,12 m². Ảnh so với chính nó ra 0. Bộ đo cũ ra 0 mảng.
  - **Độ sáng nhân 0,8–1,3 và cộng −10 đến +20:** độ nét đổi < 0,1%. Bộ đo cũ ra 0,735 lần với +20.
  - **ECC cục bộ không hội tụ** ở mức cuối: mọi cửa sổ bị bỏ với lý do `local shift did not converge`. Bộ đo cũ đo tiếp trên điểm xuất phát.
  - **Cửa sổ phẳng mất 1,44 m² dữ liệu** (đúng chỗ mảng cỏ 1 m²), vẫn trên 50%: vào `missing` với lý do `coverage …, base …`. Bộ đo cũ để `missing` rỗng.
- **Các ca của T015**, cả 2 ca đều hỏng trên bộ đo của T014:
  - **Bỏ nửa tần thấp.** Trường độ xám có vân ở mọi cỡ (1, 3, 9, 27 ô), bỏ nửa độ lệch của phần làm mượt 4σ: độ nét 1,19, trong 0,25 của bản gốc. Bộ đo T014 ra 3,31.
  - **Khối Exif không phải TIFF** ("Exif\0\0" rồi rác, hoặc đầu TIFF cụt), trong JPEG có mật độ JFIF 72 dpi: ghi `bad EXIF`. Bộ đo cũ dừng với SyntaxError hay struct.error.
  - Ca làm mờ và ca độ sáng của cửa sổ nay dùng đúng công thức của window() (a tính từ hai bên). Làm mờ 1 và 2 ô ra 0,49 và 0,14 (T014: 0,40 và 0,07).
- **Ca của T018, hỏng trên bộ đo của T017:**
  - **Ảnh cắt không ghi được.** Một thư mục nằm đúng chỗ tệp png, nên OpenCV trả False kể cả khi chạy bằng root. Ảnh cắt đó ghi `write failed`, không có png và px. Ảnh cắt kế bên vẫn ghi ra tệp.
  - **Thư mục ảnh cắt là một tệp.** Bộ đo dừng với FileExistsError trước khi khớp ảnh nào. Bộ đo cũ đo xong hết rồi mới dừng.
- **Ca của T019, hỏng trên bộ đo của T018:**
  - **Ảnh khai 20000 × 20000 trong khung SOF0:** ghi `photo unreadable: DecompressionBombError`. 5 ảnh còn lại vẫn được đo, `photos_failed` là 1. Bộ đo cũ dừng với DecompressionBombError.
  - **window() ném ZeroDivisionError:** cả 5 ảnh ghi `measurement failed: ZeroDivisionError`, 0 cửa sổ, `photos_failed` là 5. Bộ đo cũ dừng.
  - **Tham số sai, gồm 15 trường hợp:** `--crop` 3 phần, 5 phần, chữ, cạnh 0, nan, tên có `/`, tên trùng; `--n 0`; `--like` không có; `--labels` là thư mục; `--crops` là tệp; bình đồ không có; thư mục ảnh là tệp; `--out` trong thư mục không có; `--out` là thư mục. Tất cả dừng với mã 2, `register()` không được gọi, không có JSON. Tham số đúng (có `--crop road-car,…`) vẫn qua và ghi JSON. Ở bộ đo cũ, `--crop` 3 phần chạy tới `register()`.
  - Ca T013 nay ghi lý do kèm tên lỗi: tệp rỗng ra `photo unreadable: UnidentifiedImageError`, tệp cụt ra `photo unreadable: OSError`.
- **Ca của T040, hỏng trên bộ đo của T019** (trừ ca đường dẫn có dấu, vốn đạt trên Linux):
  - **Bị từ chối, có lý do:** lưới hướng nam lên trên, ô 2 × 3 cm. Ca uint16 và float 0–1 của T040 đã bỏ ở T041.
  - **Thư mục "Ảnh"** chứa thư mục ảnh "ảnh gốc", bình đồ "bình đồ.tif" và thư mục ảnh cắt "cắt" (ảnh cắt "đường"): 5 ảnh được đo, mọi ảnh cắt ghi ra png đọc lại được, ảnh cắt đường 200 × 200.
  - **Ảnh có vĩ độ 200:** ghi `bad GPS`, 5 ảnh còn lại được đo. Bộ đo cũ dừng với CPLE_AppDefinedError. Khi ground() ném ValueError hay ra inf, các ảnh ghi `bad GPS: ValueError` hay `bad GPS: not finite`.
  - Ca ảnh không đọc được nay thay `cv2.imdecode` thay vì `cv2.imread`.
- **So với bản T019 trên cùng cảnh uint8, có ảnh cắt:** JSON và các tệp png giống hệt từng byte.
- **Ca của T041, hỏng trên bộ đo của T040:**
  - **Bình đồ uint16 (×257), float32 0–1 và int32** đều bị từ chối với cùng một thông báo: phải là 8 bit, kèm lệnh `gdal_translate -ot Byte -scale`. Bộ đo T040 nhận uint16 và float.
  - **Lỗ nodata 255 và lỗ nodata 0 cạnh vùng phẳng.** Cùng bình đồ có 1 m² cỏ trên đường, mỗi 12 ô có một dải lỗ rộng 2 ô cắt ngang đám cỏ, và có nhãn đường nối. Hai bản ra cùng tóm tắt: mảng, bậc sáng ở đường nối và độ nét. Diện tích mảng trên 0,5 m², có ít nhất một đường nối.
    - Bộ đo T040 ra 0,42 m² (3 mảng) với lỗ trắng, và mất cửa sổ có cỏ (`local shift 3.00 m`) với lỗ đen.
    - Chỉ đặt RGB về 0 thì cả hai bản giống nhau, nhưng vẫn mất cửa sổ ấy (`local shift 4.08 m`). Thêm mặt nạ ở các mức thô của shift() thì đo được 0,68 m² (4 mảng).
- **So với bản T040 (a88ee58):** trên cùng cảnh uint8 không có lỗ, có ảnh cắt, JSON giống hệt (trừ METHOD) và 6 tệp png giống hệt từng byte. Có hai lỗ alpha 0 phủ trên màu thật thì chỉ độ nét trung vị đổi, từ 0,9563 thành 0,9581; mảng, cửa sổ và png giữ nguyên.
- **Ca của T042, hỏng trên bộ đo của T041:** tệp gốc có ảnh cắt tên `../../escaped`, tên `..`, hay hai tên `Road` (gốc) và `road` (`--crop`) bị từ chối với lý do, trước khi `register()` được gọi, và không có tệp nào ghi ra ngoài thư mục ảnh cắt. Tệp gốc hợp lệ, có ảnh cắt `window-P0`, vẫn ghi `window-P0.png` và `road.png`. Bộ đo cũ không từ chối, và ghi `escaped.png` lên hai cấp thư mục trên `--crops`.
- **Ca của T043, hỏng trên bộ đo của T042:** năm ảnh tên `IMG 0001.JPG`, `MAX_0045 (2).JPG`, `DJI_0001.v2.JPG`, `IMG_0001.JPG` và `P+4.JPG`. Đo không có bản gốc, rồi đưa chính JSON ấy vào `--like`, cả khi có lẫn khi không có `--crops`.
  - Kết quả: lần `--like` được nhận, ra cùng cửa sổ, cùng độ nét và cùng ảnh cắt (tên, tâm, cạnh), và `missing` rỗng.
  - Các ảnh cắt tên là `window-DJI_0001_v2`, `window-IMG_0001` (của `IMG 0001.JPG`), `window-IMG_0001-2` (của `IMG_0001.JPG`), `window-MAX_0045__2_` và `window-P_4`. Mỗi thư mục ảnh cắt có đúng năm png ấy.
  - Bộ đo cũ đặt tên `window-IMG 0001`, `window-P+4`…, và lần `--like` của nó bị từ chối.

### e2e (`e2e/flycam.ortho.mjs`)
Lệnh: `node e2e/flycam.ortho.mjs <dist> <thư mục ảnh> <thư mục ra> <low|high> [số lần=3] [like.json]`. Chạy qua `flock /dev/shm/ov118-heavy.lock nice -n 10 withchrome`.
- **Số lần** phải là số nguyên ≥ 1, nếu không e2e dừng ngay, trước khi mở trình duyệt. Trước T012, `like.json` đặt nhầm vào chỗ số lần làm vòng lặp không chạy mà e2e vẫn in PASS.
- Một tiến trình con Chromium thoát giữa lúc đọc `/proc` được bỏ qua khi đo RSS, không làm hỏng lượt chạy dài.
- e2e dừng nếu không thấy tiến trình renderer nào của trình duyệt trong `/proc` sau khi mở trang, hoặc nếu một RSS ghi ra không phải số dương. Trước T014, không có renderer thì `Math.max()` ra −Infinity, JSON ghi null mà e2e vẫn in PASS.
- **Từ T018, e2e còn báo lỗi ở cuối lượt** (sau khi đã ghi `<profile>.json`) trong các trường hợp sau:
  - Một ảnh cắt không có png. Từ T040, điều này gồm cả `crop failed`. Ảnh cắt `outside the ortho` chỉ được chấp nhận khi bản gốc cũng không có png cho nó.
  - report.json của một lần Tạo Ortho không có thời gian bước ortho. JSON bỏ trường `undefined`, nên trước đây số giờ của SC-1181 mất mà e2e vẫn in PASS.
  - **Từ T040, một ảnh ghi `measurement failed`, ở bất kỳ lần nào.** Ranh giới lỗi của T019 thay ảnh hỏng bằng ảnh kế tiếp. Ở lần 1 (không có bản gốc), điều đó lặng lẽ đổi bản gốc.
  - **Từ T040, khi có bản gốc, một ảnh mà hai bên không cùng không đọc được** (`photo unreadable`, `bad EXIF` hay `bad GPS` ở một bên, đọc được ở bên kia).
  - **Từ T042, một lần đo dưới 12 cửa sổ (SC-1182), ở bất kỳ lần nào**, kể cả lần 1 không có `like.json`, vốn là bản gốc của các lần sau. Trước đó chỉ cần hơn 0 cửa sổ.
    - Đã thử phép kiểm (lấy nguyên văn từ tệp e2e) trên kết quả dựng tay. 5 cửa sổ ở lần 1 không có bản gốc, 5 ở mọi lần có bản gốc, hay 11 ở lần 2: đều báo lỗi. Bản e2e cũ in PASS ở cả ba ca. 12 và 20 cửa sổ thì qua.
  - Còn hở: ở lần 1 không có `like.json`, ảnh bị bỏ vì dữ liệu (ECC thấp, sai tỉ lệ) vẫn được thay bằng ảnh kế tiếp. Lần đó chính là bản gốc, nên không có gì để so.
- **Nạp ảnh** qua ô "Thư mục ảnh" của trang (`setInputFiles` thư mục). Trang đọc ảnh tại chỗ, không chép vào OPFS: chép 2,4 GB vào OPFS sẽ nhân đôi RAM của `/dev/shm` trên i7. Ảnh phải là tệp thật, Playwright bỏ qua liên kết mềm.
- **Tắt "Tự lưu trên máy"**, để Căn ảnh, điểm dày và DEM ở lại trong trang. Chạy tự động một lần, chất lượng mặc định.
- **Chuỗi đầy đủ** được đo từ lúc bấm Chạy tự động đến khi trang hết bận. Thời gian là `wall`. RSS đỉnh là VmHWM, đặt lại qua `clear_refs` ngay trước khi bấm. Lượt chờ nút Bình đồ và lượt tải report.json nằm ngoài phép đo.
  - Trước T016, RSS đỉnh của chuỗi gồm cả lúc mở trang và nạp thư mục ảnh 2,4 GB, còn thời gian gồm cả lượt chờ và lượt tải đó.
  - Mỗi lần Tạo Ortho cũng đọc RSS đỉnh trước khi tải report.json.
- **Tạo Ortho… chạy lại 3 lần.** Mỗi lần ghi thời gian bước ortho, RSS đỉnh của tiến trình trang (VmHWM, đặt lại qua `clear_refs` trước mỗi lần), tải 1 phút, `orthoGrid`, `config`, ortho.tif và report.json.
  - Trước mỗi lần, e2e nghỉ 60 giây rồi mới đọc tải 1 phút. Nhờ vậy tải ghi kèm phản ánh phần còn lại của máy, không phải bước vừa chạy của chính e2e.
  - ortho_quality.py chạy sau cả 3 lần, không xen giữa các lần đo giờ. Bản đầu gọi bộ đo (khoảng 1,5 phút, 1–2 lõi) ngay trước lần kế tiếp, nên tải 1,8–2,0 ở cấu hình Tiết kiệm chủ yếu là của chính bộ đo.
- **So với bản gốc.** Khi có `like.json`, e2e đọc `<profile>.json` của lượt gốc nằm cạnh nó. e2e báo lỗi nếu lưới DEM (`grid`) hoặc độ phủ khác lượt gốc, vì khi đó bình đồ main và nhánh dựng trên hai lần căn ảnh khác nhau.
  - **Vẫn lệch FR-1186 ("lưu kết quả Căn ảnh và DEM").** e2e chưa lưu và mở lại dự án đã căn. Mỗi lượt nhánh chạy lại cả chuỗi, khoảng 6 phút.
  - Bù lại, lưới DEM và độ phủ được so với lượt gốc, nên mọi khác biệt của Căn ảnh hay DEM đều làm e2e báo lỗi thay vì lẫn vào số đo bình đồ.
  - **Chuỗi đầy đủ lặp lại được trên i7.** Ba lượt Tiết kiệm (bắt đầu lúc 09:00, 11:16 và 11:45 ngày 19/12) và hai lượt 8 luồng (09:19 và 11:31) cho cùng lưới DEM, độ phủ, lưới Ortho và số điểm dày.
  - Lượt thứ ba chạy với `like.json` của Tiết kiệm. Nó đạt, ra ortho.tif giống từng byte lượt gốc, `missing` rỗng.
- **Hai cấu hình**, dùng chế độ Tùy chỉnh vì các mức sẵn có lấy luồng và RAM theo máy:
  - low = 960 px, 2 luồng, 2 GiB, ô 480.
  - high = 1800 px, 8 luồng, 8 GiB, ô 768, như SPEC 116.
  - colmap-wasm `defaultWorkers()` chặn ở 6, nên báo cáo high ghi 6 luồng, 8192 MiB.
- **Chất lượng mặc định của trang web mới trên main** là `standard` (Điểm dày 1800 px, Nguồn Ortho 3200 px, không vào nhánh lấy màu cũ). Lượt phản hồi (960 / 960 / 960 px, 6,6 cm) dùng `original`. Trên giao diện main không chọn lại được Điểm dày "Theo ảnh đã căn": tùy chọn này chỉ hiện khi đang là 0. Chưa kiểm vì sao lượt của người dùng ra `original`, có thể bản live cũ hơn d20677d hoặc dự án mang hồ sơ cũ.

### Số gốc main 85178bb
Đo lại ngày 19/12 lúc 11:16–11:45, bằng e2e và bộ đo đã commit (T011). Dòng ortho_quality đo lại bằng bộ đo của T014 lúc 14:23–14:42, rồi bằng bộ đo của T015 lúc 16:28–16:45, trên cùng `low-1.tif` và `high-1.tif`. Hai cấu hình chạy liền nhau, mỗi cấu hình một lượt e2e, qua `flock` và `nice -n 10`. Không có lượt trình duyệt nặng nào khác giữ khóa.

| | Tiết kiệm (2 luồng, 2048 MiB) | 8 luồng yêu cầu (chạy 6), 8192 MiB |
|---|---|---|
| Cạnh ảnh: Căn ảnh / Điểm dày / Nguồn Ortho | 960 / 1800 / 3200 px | 1800 / 1800 / 3200 px |
| DEM | 3967 × 4646, 3,32 cm, phủ 45,2% | 3671 × 4392, 3,52 cm, phủ 46,8% |
| Ortho | 5047 × 5911, **2,61 cm/px** | 6335 × 7579, **2,04 cm/px** |
| Chuỗi đầy đủ | 371,9 s: tìm điểm 116,9, ghép 41,0, căn 53,0, điểm dày 114,2, DEM 7,9, ortho 37,7. RSS đỉnh 4005 MiB. Tải lúc bắt đầu 0,64 | 333,5 s: 185,8 / 22,0 / 32,0 / 56,2 / 7,0 / 29,4. RSS đỉnh 4875 MiB. Tải lúc bắt đầu 2,3 |
| Tạo Ortho lại, 3 lần | 35,26 / 35,29 / 35,16 s, **trung vị 35,3 s**. Tải 1,08 / 0,78 / 0,74 | 24,97 / 24,99 / 24,93 s, **trung vị 25,0 s**. Tải 2,46 / 1,67 / 1,07 |
| RSS đỉnh trang khi Tạo Ortho | 1258 / 1231 / 1234 MiB | 2128 / 1884 / 1868 MiB |
| ortho.tif | 168.564.752 byte, 3 lần giống từng byte | 267.658.208 byte, 3 lần giống từng byte |
| ortho_quality (T015) | 12 ảnh, 39 cửa sổ (bỏ 9). Độ nét trung vị **0,95**. 5 cửa sổ phẳng, **18,85 m²**, 33 mảng | 12 ảnh, 41 cửa sổ (bỏ 7). Độ nét trung vị **0,83**. 2 cửa sổ phẳng, **0,84 m²**, 4 mảng |
| ortho_quality (T014) | Độ nét trung vị 1,24, phần còn lại như trên | Độ nét trung vị 1,22, phần còn lại như trên |
| ortho_quality (T011–T013) | Độ nét trung vị 0,89, phần còn lại như trên | Độ nét trung vị 0,74, phần còn lại như trên |

Ghi chú về tải, số mảng và lượt đo sáng:
- **Đo lại chuỗi Tiết kiệm bằng e2e của T016** (19/12 lúc 17:16, qua `flock`, tải lúc bắt đầu 0,62, một lần Tạo Ortho). App 85178bb được dựng lại từ nhánh, vì nhánh không đổi `apps/`, `packages/` hay `crates/`.
  - Chuỗi 372,1 s (report 372,0 s), RSS đỉnh 3997 MiB. Lượt gốc: 371,9 s (report 371,3 s), 4005 MiB.
  - Một bản chép tạm của e2e in thêm RSS đỉnh trước lúc đặt lại: mở trang và nạp thư mục ảnh chỉ lên 764 MiB. Ở main, con số 4005 MiB vì vậy đúng là đỉnh của chính chuỗi. Lỗi chỉ làm sai số ở nhánh nào có lúc nạp ảnh cao hơn chuỗi.
  - Lưới DEM và độ phủ bằng lượt gốc (e2e chạy với `like.json`). ortho.tif giống từng byte lượt gốc, ortho_quality ra đúng số của tệp gốc T015. Tạo Ortho mất 35,16 s, RSS đỉnh 1267 MiB.
- Tải 2,46 ở lần đầu của 8 luồng vẫn còn một phần của chuỗi đầy đủ 6 luồng ngay trước nó: 60 giây nghỉ chỉ xóa khoảng 63% tải trung bình 1 phút.
- Cửa sổ phẳng ở Tiết kiệm: 3 cửa sổ trên đường (10,23, 0,68 và 7,72 m²), 2 trên đường hoặc cỏ cắt (0,22 và 0 m²). Ở 8 luồng, ảnh được chọn khác, chỉ 2 cửa sổ phẳng nên số mảng ít.
- **Đo lại bằng bộ đo T014.** Ảnh, cửa sổ, cửa sổ bị bỏ, cờ phẳng, diện tích và số mảng giống hệt bản T013 ở cả hai cấu hình:
  - không cửa sổ nào bị bỏ vì ECC cục bộ không hội tụ;
  - phép so sắc độ chính xác không thêm ô sai nào còn lại sau phép mở và ngưỡng 0,1 m²;
  - tiêu cự không đổi (PixelXDimension 5472 bằng bề rộng ảnh).
- Chỉ độ nét đổi, do mẫu số mới.
- **Đo lại bằng bộ đo T015.** Ảnh, cửa sổ, cửa sổ bị bỏ, cờ phẳng, diện tích và số mảng lại giống hệt; chỉ độ nét đổi, do cách so mới.
- **Lượt đo sáng (bản đầu của e2e và bộ đo).**
  - Tạo Ortho: 37,8 s ở tải 1,8–2,0 và 32,4 s ở tải 3,3–6,4. Tải đó gồm cả bộ đo của chính e2e và một việc nice 19 của cụm này.
  - Độ nét theo bộ đo cũ: 1,22 và 1,05.
  - Diện tích mảng, cửa sổ và ortho.tif giống lượt đo lại.
  - Bộ đo cũ cũng không dùng làm gốc được nữa (xem mục Ngưỡng ở trên).

**Độ nét và SC-1182 theo bộ đo T015.** main ra 0,95 ở Tiết kiệm và 0,83 ở 8 luồng (T014: 1,24 và 1,22; T011–T013: 0,89 và 0,74). Bình đồ nội suy hoàn hảo từ chính ảnh ra 0,85–1,00 (song tuyến) và 0,96–1,08 (Lanczos) trên MAX_0045.
- **Tách từng cửa sổ** (trung vị, p10–p90, bình đồ / ảnh):

  | | Tiết kiệm, 39 cửa sổ | 8 luồng, 41 cửa sổ |
  |---|---|---|
  | Phương sai LoG | 0,91 (0,71–1,98) | 0,78 (0,64–1,45) |
  | a, độ lệch trong dải 2σ–3σ | 0,99 (0,81–1,62) | 0,97 (0,84–1,59) |
  | Độ nét | **0,95** (0,67–1,19) | **0,83** (0,62–1,13) |
  | Cửa sổ trên 1 | 18 (T014: 28) | 6 (T014: 29) |

- **Vì sao số main giảm so với T014.** Ở Tiết kiệm, độ lệch chuẩn của độ sáng làm mượt 4σ của bình đồ chỉ bằng 0,84 lần của ảnh (đo ở T014), trong khi độ sáng trung bình bằng nhau. Ngay trên LoG, ở dải 2σ–3σ, độ tương phản lại gần bằng nhau (a = 0,99). Phần tương phản bình đồ main thiếu nằm ở tần thấp, và T014 đã tính phần đó thành nét hơn.
- **Cửa sổ phẳng trên đường** là nơi T014 sai nhiều nhất: mẫu số làm mượt 4σ gần 0, nên độ nét ra 3,97–11,04 ở Tiết kiệm và 8,38 ở 8 luồng. T015 ra 0,42–1,18 và 0,78–0,83.
- **Độ nét vẫn > 1 ở một phần cửa sổ.** Bình đồ hoàn hảo ra 0,84–1,08. Phần vượt lên có thể là năng lượng của nhiễu: ô vuông, mảng lốm đốm và mép răng cưa (phần 1) cũng làm tăng LoG. Bộ đo không tách được chi tiết thật với nhiễu, nên độ nét phải đọc cùng diện tích mảng và ảnh cắt.
- **Vế 8 luồng, ≥ 0,8:** main đạt sát ngưỡng (0,83), nên vế này gần như không phân biệt được main.
- **Vế Tiết kiệm, "≥ 2 lần main":** cần ≥ 1,91. Không bình đồ nào đạt, kể cả bình đồ hoàn hảo, vì mỗi bình đồ được so với ảnh ở ô của chính nó.
- SC này viết theo lượt phản hồi 6,6 cm, nhưng main với chất lượng mặc định đã ra 2,6 cm.
- Cần quyết định lại cách so ở cả hai vế. Bộ đo không tự đổi SC.

### Ảnh cắt đoạn đường có xe (SC-1183)
Tâm (610848,0; 5277714,0) EPSG:32633, cạnh 16 m. Tên trong JSON là `road-car`.
- **Cả hai cấu hình main:**
  - Mặt đường bê tông phủ mảng cỏ khoảng một phần ba.
  - Mảnh tối của xe vương ra mặt đường cạnh xe.
  - Cỏ phía trên bên trái có ô vuông lệch màu ở chỗ ghép ảnh.
  - Mép thân xe răng cưa.
- **Ảnh gốc MAX_0045 ở cùng chỗ:** mặt đường sạch, có vết nứt dọc.

### Tệp kết quả (RAM của i7, mất khi khởi động lại)
- **`/dev/shm/ov118-do` đã mất lúc 20:08:48 ngày 19/12**, dù máy không khởi động lại. systemd RemoveIPC xóa nó khi phiên ubuntu cuối cùng đóng (tiến trình giữ phiên cũ đã dừng) và user@1000 dừng. Từ đó, tiến trình `ov118-shm-keeper` (8 giờ) giữ phiên.
  - Các số dưới đây vẫn đúng.
  - Mọi tệp phải dựng lại bằng các lệnh bên dưới, **sau khi PR #91 gộp**, bằng bộ đo đã gộp (METHOD 4). Bản `-t015` (METHOD 3) không dùng được với bộ đo này nữa, nên việc chép `-t015` đè lên tên gốc nêu bên dưới không còn áp dụng.
- `/dev/shm/ov118-do/main-low/`:
  - `low.json`: kết quả e2e (chuỗi đầy đủ, thời gian, tải, RSS, cấu hình và chỉ số của 3 lần). e2e của cụm sau đọc tệp này để so lưới DEM.
  - `low-1-quality.json`: bộ đo trên lần 1 do chính e2e gọi. Lần 2 và 3 đo với `--like` tệp này.
  - `low-base.json`: gốc để so `--like` ở Tiết kiệm. Cùng cửa sổ và cùng tóm tắt với `low-1-quality.json`, thêm ảnh cắt `road-car`.
  - `low-base-crops/`: road-car và một cửa sổ mỗi ảnh.
  - **Tạm thời, đến khi PR #91 gộp.** Hai tên `low-1-quality.json` và `low-base.json` vẫn giữ bản đo bằng bộ đo T013 (7b85ec2): cụm ghep đang đo nhánh của nó bằng bộ đo đó, và bộ đo cũ từ chối tệp gốc có METHOD. Bản của bộ đo hiện tại (T015, METHOD 3) nằm ở `low-1-quality-t015.json` và `low-base-t015.json`; bản `-t014` đã xóa. Gộp xong thì chép bản `-t015` đè lên tên gốc.
  - `low-full.json`, `low-{1,2,3}.json` (report.json của trang), `low-1.tif`.
- `/dev/shm/ov118-do/main-high/`: tương tự với `high-…`.
- **Lệnh dựng tệp gốc**, chạy sau e2e. Khi bộ đo đổi cách đo (METHOD), trước hết đo lại lần 1 như e2e đo, vì `--like` từ chối tệp đo bằng cách cũ:

  ```
  python tools/flycam/ortho_quality.py /dev/shm/ov118-do/main-low/low-1.tif /dev/shm/helenenschacht/images \
    --out /dev/shm/ov118-do/main-low/low-1-quality.json --crops /dev/shm/ov118-do/main-low/low-1-crops
  python tools/flycam/ortho_quality.py /dev/shm/ov118-do/main-low/low-1.tif /dev/shm/helenenschacht/images \
    --out /dev/shm/ov118-do/main-low/low-base.json --like /dev/shm/ov118-do/main-low/low-1-quality.json \
    --crops /dev/shm/ov118-do/main-low/low-base-crops --crop road-car,610848,5277714,16
  ```

  Với 8 luồng thì đổi `low` thành `high`.
  - Bộ đo của T012 chạy lại lệnh này, và chạy `--like` chính tệp gốc, ở cả hai cấu hình (19/12, 12:53–12:56): tóm tắt, cửa sổ, ảnh và 13 ảnh cắt giống hệt tệp gốc.
  - T014 dựng lại cả hai tệp lần 1 và hai tệp gốc bằng hai lệnh trên (19/12, 14:23–14:42), rồi chạy `--like` chính tệp gốc: tóm tắt giống hệt, `missing` rỗng. Sau đó chép sang tên `-t014` và trả bản T013 về tên gốc (xem trên).
  - T015 chạy hai lệnh trên với tên ra `-t015` (`--out …-1-quality-t015.json`, `--like …-1-quality-t015.json`, `--out …-base-t015.json`), qua `flock` và `nice -n 10` (19/12, 16:28–16:45). Ảnh cắt ghi vào thư mục tạm rồi xóa, để thư mục ảnh cắt chung giữ nguyên cho cụm ghep. `--like` chính tệp gốc: tóm tắt giống hệt, `missing` rỗng.
  - `low-2/3-quality.json` và `high-2/3-quality.json`, cùng phần chất lượng trong `low.json` và `high.json`, vẫn là số của bộ đo cũ.
- **Cụm sau đo nhánh** (với bộ đo T015, trước khi PR #91 gộp, thay `low-base.json` bằng `low-base-t015.json`):
  - Chạy bộ đo trên một bình đồ: `python tools/flycam/ortho_quality.py <ortho.tif> /dev/shm/helenenschacht/images --out b.json --like /dev/shm/ov118-do/main-low/low-base.json --crops <thư mục>`. So `summary` với `summary.base` và xem `summary.missing`.
  - Hoặc chạy e2e: `node e2e/flycam.ortho.mjs <dist> /dev/shm/helenenschacht/images <ra> low 3 /dev/shm/ov118-do/main-low/low-base.json`.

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
