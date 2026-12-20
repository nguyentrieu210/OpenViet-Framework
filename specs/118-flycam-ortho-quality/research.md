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

### Quyết định của chủ dự án (19/12/2026)
Chủ dự án duyệt bốn điểm còn chờ từ T030–T032. spec.md và plan.md ghi lại ở T035.
1. **SC-1184:** giữ ≤ 3/255 ở Tiết kiệm. Ở 8 luồng, mức đo sau T032 (3,29) được nhận cho đợt phát hành này. Làm mượt đường nối thêm (bù sáng theo từng ảnh, dải trộn rộng hơn) để một spec sau: dòng T036 trong tasks.md, chưa đánh dấu.
2. **SC-1182 viết lại:** trung vị độ nét trên các cửa sổ chung với main 6c5a747 không thấp hơn của main quá 10%, ở cả hai cấu hình (Tiết kiệm và 8 luồng), đo bằng ortho_quality METHOD 4 trên ≥ 12 cửa sổ. Bỏ hai vế "≥ 0,8" và "≥ 2 lần main".
3. **FR-1184 đổi:** ô mà mọi ảnh phủ nó đều thấy bị che, hoặc đáy hố của bề mặt chiếu không ảnh nào thấy, không để trống nữa. Ô đó lấy màu từ ảnh phủ nó có điểm cao nhất, bỏ qua che khuất, như Agisoft, để rừng hết lỗ trống. Ô ngoài mọi khung ảnh vẫn để trống. Làm ở T035.
4. **Lệch FR-1183** (bỏ cả cửa sổ 1 m có MAD > 0,5 m) được nhận.

### Đã đổi (T035)
- **Nhãn khối** (`orthoLabels`):
  - Khối mà có ảnh thấy tâm khối thì chọn như T031.
  - Khối mà các ảnh khung có chứa tâm khối đều bị che ở đó thì nhận ảnh có `viewScore` cao nhất trong số đó, bỏ qua che khuất. Bằng điểm thì ảnh đứng trước theo thứ tự máy ảnh thắng.
  - Khối này giữ nhãn qua bốn lượt làm mượt. Luật 0,9 so với điểm của ảnh thấy khối, mà ở khối này không ảnh nào thấy.
  - Khối nằm ngoài mọi khung ảnh, hoặc bề mặt chiếu không có cao độ ở tâm, vẫn mang nhãn 0.
- **Màu** (dải chiếu trong ortho.worker.ts): mỗi ô lấy màu theo ba bậc.
  1. Các ảnh có nhãn quanh ô và thấy ô: trộn như T031, trọng số tổng 1.
  2. Không ảnh có nhãn nào thấy ô: ảnh thấy ô có điểm cao nhất, như T031.
  3. Không ảnh nào thấy ô: ảnh có khung chứa ô có điểm cao nhất, bỏ qua che khuất. Ở T031, ô này để trống.
  - Bậc 2 và 3 dùng chung mảng `weights` như trước: một ảnh thấy ô xếp hạng 2 + điểm, một ảnh chỉ có khung chứa ô xếp hạng bằng điểm. Không thêm byte mỗi ô.
  - Ô ngoài mọi khung ảnh, hoặc nơi bề mặt chiếu trống, vẫn để trống.
  - Thứ tự máy ảnh và tiêu chí bằng điểm giữ như cũ, nên kết quả vẫn xác định. Ô khôi phục từ phần đã lưu không đổi được màu của ô khác.
- **`algo: 5`.** Ô Ortho lưu mới ghi `algo: 5`. Phần `algo: 4` (T031, T032) hoặc cũ hơn bị bỏ, Ortho tính lại trên DEM đã lưu, Nhật ký ghi "Ortho tính lại theo cách mới". e2e resume nay tiêm một phần `algo: 4`.
- **Unit** (scripts/flycam.test.mjs):
  - Hộp cao 4 m, chỉ có ảnh A nghiêng 20°: phía sau hộp nay lấy màu A (đỏ), không còn trống. Trên bản trước T035, ô x 5, 6, 7 m ra `[0, 0]`.
  - Ảnh C nhìn thẳng chỉ có khung tới x = 2 m: ô phía tây có màu C, ô phía đông để trống. Phép kiểm này là chốt chặn, đạt cả trên bản trước T035.
  - Nhãn trên cảnh hộp: ảnh A nghiêng phủ cả lưới, ảnh B nhìn thẳng chỉ có khung tới x = 4 m. Khối trong bóng hộp nhận nhãn A. Mọi khối có nhãn, hai lần chạy ra cùng nhãn, mỗi nhãn là một vùng liền (4 hướng). Trên bản trước T035, các khối trong bóng mang nhãn 0.
  - Trọng số tổng 1 và dải chuyển ở đường nối: giữ nguyên ca của T031 (hai ảnh cùng xám 100, đường nối 100 | 160), vẫn đạt.

### Xuất nhãn cho bộ đo (T033)
- e2e `flycam.ortho.mjs` mở trang với `?orthoLabels`. Sau mỗi lần Tạo Ortho, nếu trang có `window.flycamOrthoLabels`, e2e lưu mảng nhãn thành `<profile>-<lần>-labels.json`.
- Khi đo, một đoạn Python trong e2e (rasterio) đổi mảng đó thành GeoTIFF nhãn trên lưới ortho.tif: mỗi nhãn khối lặp trên B × B ô, cùng phép biến đổi và hệ tọa độ, 0 là trống. Tệp này đi vào `ortho_quality.py --labels`.
- Bản dựng không có nhãn (main) được đo không có `--labels`, như trước.
- Thử trên mảng nhãn Tiết kiệm của T032 (240.090 khối, B = 15) với một GeoTIFF rỗng cùng lưới: tệp nhãn cùng lưới và cùng phép biến đổi, mỗi khối mang đúng nhãn của mảng.
- Dòng PASS của e2e in thêm bậc sáng đường nối trung vị.

### Đo trên helenenschacht (19/12 23:22 – 20/12 01:08), bộ đo trong repo (T033, T035)
Điều kiện như các mục trên: i7 dùng chung với production, ảnh đọc tại chỗ trong `/dev/shm`, Chromium headless `--disable-gpu`, `nice -n 10`, mỗi lúc một việc nặng (`flock`). Khác ở:
- **Bộ đo lấy từ repo, không chép:** `tools/flycam/ortho_quality.py` của main (643d9bd, METHOD 4, MIN_WINDOWS 12) và `e2e/flycam.ortho.mjs` của commit 046393c (có bước xuất nhãn T033).
- **Các bản:**
  - main = 6c5a747 (bản đang chạy);
  - nhánh = 046393c (T035);
  - T032 = 1dd3a62: một lần Tạo Ortho mỗi cấu hình, để có vùng có màu và số đo trước T035 cùng bộ đo.
  - Mỗi bản dựng từ `git archive` vào `/dev/shm`.
- **Ngữ cảnh mặc định của Playwright** cho mọi bản và cả hai cấu hình. Tiết kiệm = 960 px, 2 luồng, 2048 MiB. 8 luồng = 1800 px, 8 luồng yêu cầu (trang chạy 6), 8192 MiB.
- **Lượt 1 của main là gốc.** `<cấu hình>-base.json` dựng từ ortho.tif lần 1 của main, `--like` chính lần đo đó, thêm ảnh cắt road-car theo lệnh mục 2. Nhánh và T032 đo `--like` tệp gốc này. Vì vậy "main cùng cửa sổ" là số của main trên đúng các cửa sổ mà bản kia đo được.
- Thời gian là bước ortho trong report.json của 3 lần Tạo Ortho sau Chạy tự động.

| Cấu hình | Bản | Tạo Ortho, giây (3 lần) | Tải 1 phút | RSS trước / đỉnh khi Tạo Ortho | Chạy tự động: thời gian, RSS đỉnh |
|---|---|---|---|---|---|
| Tiết kiệm | main 6c5a747 | **49,8** (49,64 / 49,82 / 49,78) | 0,91 / 0,71 / 0,85 | 476–490 / 1490, 1590, 1517 MiB | 393 s, 3985 MiB |
| Tiết kiệm | T032 (1 lần) | 132,5 | 0,79 | 481 / 1792 MiB | 472 s, 4045 MiB |
| Tiết kiệm | nhánh | **135,1** (135,09 / 134,82 / 135,12) | 0,95 / 1,34 / 0,88 | 479–488 / 1800, 1800, 1723 MiB | 474 s, 3975 MiB |
| 8 luồng | main 6c5a747 | **79,75** (79,75 / 79,75 / 79,28) | 1,35 / 1,15 / 1,32 | 461–485 / 3198, 3344, 3358 MiB | 388 s, 4888 MiB |
| 8 luồng | T032 (1 lần) | 181,0 | 2,11 | 494 / 4176 MiB | 488 s, 4926 MiB |
| 8 luồng | nhánh | **186,6** (185,90 / 187,79 / 186,56) | 1,44 / 1,34 / 0,96 | 471–529 / 4423, 4262, 4412 MiB | 491 s, 4882 MiB |

- Lưới Ortho của main và nhánh như nhau: Tiết kiệm 6783 × 7944, 1,94 cm/px; 8 luồng 11386 × 13622, 1,135 cm/px.

| Cấu hình | Bản | Cửa sổ đo được | Độ nét trung vị | main cùng cửa sổ | Nhánh / main | Cửa sổ phẳng: mảng sai màu | main cùng cửa sổ | Bậc sáng ở đường nối, trung vị |
|---|---|---|---|---|---|---|---|---|
| Tiết kiệm | main 6c5a747 | 35 | 0,804 | | | 1: 3,514 m², 4 mảng | | (không có nhãn) |
| Tiết kiệm | T032 (1 lần) | 25 | 0,700 | 0,738 | 0,949 | 1: 0 m² | 3,514 m² | 3,01 (41 đường nối) |
| Tiết kiệm | nhánh | 21 | **0,717** | 0,779 | **0,921** (thấp hơn 7,9%) | 1: **0 m²** | 3,514 m² | **2,78** (39 đường nối) |
| 8 luồng | main 6c5a747 | 36 | 0,810 | | | 2: 1,845 m², 4 mảng | | (không có nhãn) |
| 8 luồng | T032 (1 lần) | 21 | 0,805 | 0,820 | 0,983 | 2: 0 m² | 1,845 m² | 1,22 (23 đường nối) |
| 8 luồng | nhánh | 28 | **0,790** | 0,820 | **0,964** (thấp hơn 3,6%) | 2: **0 m²** | 1,845 m² | **1,74** (27 đường nối) |

- 3 lần Tạo Ortho của mỗi bản ra cùng tóm tắt ortho_quality.
- **Trên 21 cửa sổ Tiết kiệm cả main, T032 và nhánh cùng đo:**
  - Độ nét 0,779 / 0,700 / 0,717.
  - Bậc sáng ở đường nối: T032 3,01, nhánh 2,78, cùng 39 đường nối.
  - Với bộ đo METHOD 4, T032 nằm ngay trên mức 3 ở Tiết kiệm; T035 đưa xuống dưới, nhưng sát.
  - T032 đo được thêm 4 cửa sổ mà nhánh không đo được: MAX_0124 ×3 và MAX_0049.
- **Trên 20 cửa sổ 8 luồng cả ba cùng đo:**
  - Độ nét 0,820 / 0,807 / 0,799 (main / T032 / nhánh).
  - Bậc sáng ở đường nối: T032 1,27, nhánh 1,36, cùng 22 đường nối.
  - Ở 8 luồng, T035 kém T032 một chút ở cả hai số, vẫn xa giới hạn.
  - T032 đo bằng METHOD 4 ra 1,22 trên 23 đường nối, so với 3,29 trên 74 đường nối bằng bộ đo db64638. Phần giảm đó đến từ bộ đo và tập cửa sổ, không từ T035.
- **Cửa sổ nhánh không đo được mà main đo được.**
  - Tiết kiệm, 14 cửa sổ:
    - MAX_0085 ×4: "scale off", lỗi khớp cả ảnh như MAX_0043 ở T032.
    - MAX_0124 ×3: ECC 0,50. Cửa sổ thứ tư main cũng không đo được.
    - MAX_0164 ×4: ECC 0,44.
    - MAX_0049, MAX_0107, MAX_0167: mỗi ảnh một cửa sổ, dịch cục bộ 6,29 m, 2,33 m, hoặc không hội tụ.
  - 8 luồng, 8 cửa sổ: MAX_0103 ×4 (ECC 0,42), MAX_0142 ×2 (dịch cục bộ không hội tụ), MAX_0023 và MAX_0158 (dịch cục bộ 2,12 m và 2,09 m).
  - e2e kết thúc bằng "lost windows the base measured". Đây là điều kiện của bộ đo, không phải SC. Các số trên lấy trước bước đó, như T032.

**Vùng có màu và khối không ảnh nào thấy (T035, trước và sau).**
- Vùng có màu là tỉ lệ ô có alpha > 0 trên cả lưới ortho.tif, đọc ở độ phân giải đầy đủ. main ra đúng độ phủ DEM (45,2% Tiết kiệm, 46,8% 8 luồng).
- Mục T031 ghi main 56,2%, nay main ra 45,2%; chưa rõ vì sao. Số của T032 khớp mục T032 (87,2% ở 8 luồng). Chỉ so các số trong bảng này với nhau.

| Cấu hình | main 6c5a747 | T032 (1dd3a62) | nhánh (T035) |
|---|---|---|---|
| Tiết kiệm | 45,2% | 86,75% | **92,34%** |
| 8 luồng | 46,82% | 87,15% | **92,77%** |

- **Khối nhãn ở Tiết kiệm** (240.090 khối 15 × 15 ô, 221.495 khối nằm trong khung ít nhất một ảnh):
  - Trước T035 (T032): 31.999 khối không nhãn. Trong đó 13.404 khối nằm trong khung ảnh mà không ảnh nào thấy tâm, như chẩn đoán ở T031; 18.595 khối nằm ngoài mọi khung.
  - Sau T035: 18.595 khối không nhãn, đều ngoài mọi khung. 0 khối trong khung ảnh còn thiếu nhãn.
  - Không khối nào có nhãn trước mà mất nhãn sau. 94,41% khối giữ đúng nhãn cũ.
  - Ô Ortho trong các khối không nhãn có màu 0,33%: đó là ô ở rìa khối, nơi một ảnh vẫn có khung chứa ô dù khung không chứa tâm khối.
- **Khối nhãn ở 8 luồng** (229.512 khối 26 × 26 ô):
  - Trước T035: 29.554 khối không nhãn.
  - Sau T035: 16.619 khối không nhãn. Theo mã, đó là khối ngoài mọi khung ảnh hoặc nơi bề mặt không có cao độ ở tâm. Ở 8 luồng không có chẩn đoán ngoại tuyến để đếm riêng.
  - 12.935 khối trước không nhãn nay có nhãn. Không khối nào mất nhãn; 94,35% giữ đúng nhãn cũ.
  - Ô trong khối không nhãn có màu 0,357%.

**Đoạn đường có xe** (ảnh cắt `road-car`, tâm 610848; 5277714 EPSG:32633, cạnh 16 m; tệp `road-car.png` trong thư mục `*-crops` của từng lần đo):
- main 6c5a747, Tiết kiệm: khoảng một phần ba đến một nửa mặt đường phủ mảng cỏ vụn. Đầu xe vỡ thành mảnh tối, có mảng xám vương ra cỏ. Cây phía trên bên trái thành các ô vuông sáng tối.
- main 6c5a747, 8 luồng: như Tiết kiệm. Khoảng một phần ba mặt đường có mảng cỏ, xe vỡ mảnh, cây phía trên bên trái có mảng sáng hình đa giác.
- Nhánh, Tiết kiệm:
  - Mặt đường sạch, không còn mảng cỏ, không thấy ô sáng tối hình thoi hay đường nối.
  - Xe liền, mép thẳng, kính và cốp rõ. Người trên đường rõ.
  - Cây phía trên bên trái ra hình cây, không còn ô vuông.
- Nhánh, 8 luồng: như Tiết kiệm, nét hơn. Mặt đường sạch, xe liền, người trên đường rõ, cây ra hình cây.
- **Rừng** (ảnh cắt `window-MAX_0150`, Tiết kiệm):
  - main vỡ thành ô vuông.
  - Nhánh không còn lỗ trống. Nửa phải nét. Nửa trái thành vệt chéo kéo dài: ở đó ô lấy màu từ một ảnh nghiêng chiếu lên bề mặt nằm thấp hơn tán cây.

### Kết luận theo SC (T033, T035)
Theo SC sau quyết định ngày 19/12/2026, với số đo ở trên:
- **SC-1181, độ phân giải và bộ nhớ:** đạt.
  - Ô Ortho 1,135 cm ở 8 luồng (≤ 1,5 cm) và 1,94 cm ở Tiết kiệm (≤ 2,5 cm), nguồn 5.472 px.
  - RSS đỉnh Tiết kiệm 1800 MiB ≤ 2,5 GiB, không lỗi bộ nhớ.
  - main 6c5a747 đo lại cùng lượt: Tiết kiệm 1590 MiB, 8 luồng 3358 MiB.
- **SC-1182, độ nét trên cửa sổ chung với main 6c5a747:** đạt ở cả hai cấu hình.
  - Tiết kiệm: 0,717 so với 0,779 trên 21 cửa sổ, thấp hơn 7,9% (giới hạn 10%).
  - 8 luồng: 0,790 so với 0,820 trên 28 cửa sổ, thấp hơn 3,6%.
  - SC chỉ so trên cửa sổ chung. Những cửa sổ nhánh không đo được (14 và 8, liệt kê ở trên) không vào phép so.
- **SC-1183, mảng sai màu:** đạt.
  - Cửa sổ phẳng: 0 m² so với 3,514 m² của main ở Tiết kiệm (1 cửa sổ phẳng) và 1,845 m² ở 8 luồng (2 cửa sổ phẳng), tức −100%. Mẫu nhỏ: bộ đo METHOD 4 chỉ còn 1–2 cửa sổ phẳng trên helenenschacht.
  - Đoạn đường có xe: không còn mảng cỏ trên mặt đường ở cả hai cấu hình (mục trên).
- **SC-1184, đường nối:** đạt.
  - Tiết kiệm 2,78 ≤ 3, trên 39 đường nối.
  - 8 luồng 1,74, trên 27 đường nối, dưới cả mức 3,29 đã nhận lẫn 3.
  - Phần giảm so với 3,29 của T032 đến từ bộ đo và tập cửa sổ: cùng T032 đo bằng METHOD 4 ra 1,22.
  - Tiết kiệm sát mức. Trên 21 cửa sổ chung, T032 ra 3,01 và nhánh 2,78, nên nếu bộ đo mất hoặc thêm vài cửa sổ thì số có thể vượt 3.
- **SC-1185, thời gian:** đạt. Tiết kiệm 135,1 s = 2,3 phút ≤ 15 phút; 8 luồng 186,6 s = 3,1 phút ≤ 6 phút. Trung vị 3 lần, tải 1 phút 0,9–1,4.
  - So với T032 cùng lượt (một lần mỗi cấu hình: Tiết kiệm 132,5 s, 8 luồng 181,0 s), T035 chậm hơn 3–6 s, vì tô thêm khoảng 5,6% lưới.
- **SC-1186, chạy tiếp và tương thích:** đạt.
  - Trong verify, e2e wasm phần resume đạt trên bản nhánh: ô `algo: 4` được tính lại, ô `algo: 5` được khôi phục, 4 mã SHA-256 giống nhau.
  - Bản trước T035 (f13a55e) chạy e2e resume mới thì lỗi như mong đợi: nó khôi phục ô `algo: 4` thay vì tính lại.
  - e2e local, workbench, viewer, wasm (gồm S3) và quick đạt.
- Vì vậy T031, T033 và T035 được đánh dấu xong.
- **T034** (ORTHO_CELL_BYTES) không làm ở đây. Đổi số này đổi lưới Tiết kiệm, nên phải đo lại SC-1181 tới SC-1185 ở Tiết kiệm, không rẻ. Với bề mặt chiếu và T035, Tạo Ortho Tiết kiệm thêm khoảng 1,3 GiB (1800 MiB đỉnh, 480 MiB trước), vẫn trong 2,5 GiB.

### Còn lại sau T035
- **T036:** làm mượt đường nối thêm, cho một spec riêng (chủ dự án duyệt). Bậc sáng Tiết kiệm 2,78 sát mức 3; T036 sẽ cho thêm khoảng cách.
- **Rừng:** hết lỗ trống, nhưng nơi bề mặt chiếu nằm thấp hơn tán cây thì ảnh nghiêng chiếu lên thành vệt kéo dài (cửa sổ MAX_0150). Cần một bề mặt tốt hơn ở rừng; không thuộc SC nào của spec này.
- **Cửa sổ nhánh không đo được:** MAX_0085 "scale off" ở Tiết kiệm, như MAX_0043 ở T032; MAX_0124, MAX_0164 (Tiết kiệm) và MAX_0103 (8 luồng) có tương quan ECC 0,42–0,50. Chưa tìm nguyên nhân.
- **T034:** ORTHO_CELL_BYTES chưa đo lại (mục trên).
- **Bình đồ cũ khi Tạo Ortho lại bị dừng hoặc lỗi:** không còn trong phiên, chỉ bản tự lưu giữ nó (từ T032).
- **Tệp đo** nằm ở `~/ov/wt/flycam-118-ghep-q-m4` trên i7, không commit: JSON của từng lần đo, `<cấu hình>-base.json`, mảng nhãn và ảnh cắt.

### Sửa theo rà PR #93 lượt hai (T037)
Rà lại PR #93 sau T035 nêu ba lỗi quan trọng. Cả ba đều đúng khi đọc lại mã.

- **report.json sau khi thả bình đồ (T032).**
  - T032 xoá ortho.png và ortho.tif khỏi bộ tệp và chỉ cắt `report.files` trong bản sao của trạng thái. Tệp report.json trong cùng bộ tệp vẫn là bản cũ, mà Xuất… tải đúng tệp đó.
  - Sau Dừng hoặc lỗi, report.json xuất ra vẫn liệt kê ortho.png và ortho.tif đã mất. Mở kết quả trên thư mục đó báo "Thiếu hoặc sai tệp ortho.png".
  - Sửa: `dropOrtho` (results.ts) bỏ ortho.* khỏi bộ tệp và `report.files`, bỏ `orthoGrid` (Mở kết quả kiểm lưới này) và `config.orthoPixels`, rồi dựng lại report.json trong bộ tệp từ báo cáo đã cắt. Báo cáo cũ, mà lượt mới đọc để dùng lại DEM, giữ nguyên.
  - Đã rà mọi chỗ đọc: ExportPane liệt kê report.json cùng `report.files` và tải từ bộ tệp; Mở kết quả (`load`) kiểm từng tệp trong `report.files` theo SHA-256; phần xuất S3 cần `webOrtho` và ortho.tif nên tắt; bản tự lưu chỉ ghi kết quả của lượt mới, nên bản tự lưu cũ vẫn giữ bình đồ.
  - Còn lại trong báo cáo đã cắt: các cảnh báo về Ortho và thời gian bước ortho của lượt trước, chỉ để đọc.
- **Thả bình đồ theo kết quả đang hiện (T032).**
  - T032 chỉ thả khi có mô hình trong phiên để dùng lại (`previous`) và không phải mở bản tự lưu. Có những đường vẫn giữ kết quả đang hiện trong lúc dựng Ortho mới: bật lại Tự lưu hoặc Chép ảnh (`detach()` bỏ mốc tự lưu, nên khi Tự lưu bật mà không có mốc thì không có `previous`), mở hoặc chạy tiếp một bản tự lưu khi đang hiện kết quả khác.
  - Bình đồ của nhánh lớn gần gấp đôi main, nên các đường này chạm giới hạn 2 GiB Blob trong bộ nhớ của Chrome sớm hơn (NotReadableError ở ortho.tif, mục T032).
  - Sửa (HostedFlycam.tsx): thả khi kết quả đang hiện có bình đồ và lượt này sẽ làm Ortho (Tạo Ortho, hoặc Chạy tự động với hồ sơ có Ortho), kể cả khi mở hay chạy tiếp bản tự lưu. `last` (kết quả đưa cho processBrowser để dùng lại DEM) giữ như cũ: nó là chính kết quả đang hiện khi có mô hình trong phiên, và surface.ts chỉ đọc lưới DEM, `dsmRange`, `dtmRange`, độ phủ và bốn tệp dsm/dtm của nó.
- **Ngân sách Ortho tính bề mặt chiếu cho mọi bộ giải mã (FR-1181).**
  - T032 cộng `(bộ giải mã − 1) × bề mặt`, coi bản của bộ giải mã cuối là bản của trang. Nhưng bản của trang cũng là bộ nhớ mới so với trước FR-1183: trang vẫn giữ DSM `z`, các dải nhận lát của bề mặt chiếu (trước FR-1183 là lát của DSM), và mỗi bộ giải mã giữ một bản đủ.
  - Sửa: `held` cộng `4 × bộ giải mã × số ô bề mặt`. DSM và các lát của dải có từ trước FR-1183, lúc đo ORTHO_CELL_BYTES (mục 3), nên không cộng thêm.
  - Phần tạm của luồng Ortho số 0 khi dựng bề mặt và nhãn, đọc từ mã: bản sao DSM nhận qua postMessage 4 byte, `tmp` của phép Gauss 4 byte, các mức kéo-đẩy khoảng 4/3 byte, `cover` 1 byte mỗi ô bề mặt, tức khoảng 10,3 byte mỗi ô ngoài chính bề mặt (khoảng 190 MB ở Tiết kiệm). Nhãn thêm vài mảng theo khối (khoảng 1/225 số ô Ortho mỗi mảng ở Tiết kiệm) và một bản đồ chiều sâu mỗi lần một ảnh. Các mảng này hết tham chiếu khi luồng trả bề mặt và nhãn, trước khi bộ giải mã hay dải nào bắt đầu, nên không cộng vào ngân sách của bước dải.
  - **Lưới Tiết kiệm đổi** (1 bộ giải mã, DEM 3967 × 4646 = 18,43 triệu ô, thêm 73,7 MB): số ô tối đa từ 53,88 triệu xuống 48,62 triệu, ô Ortho từ 1,94 lên 2,05 cm/px, lưới từ 6783 × 7944 thành 6443 × 7546. Vẫn ≤ 2,5 cm/px của SC-1181.
  - **Lưới 8 luồng không đổi** (trang chạy 6 luồng: 2 bộ giải mã, tối đa 4 dải nên tối đa 4 khung; DEM 3671 × 4392 = 16,12 triệu ô, thêm 129 MB thay cho 64,5 MB): ô theo bộ nhớ 1,044 cm, vẫn mịn hơn ô gốc 1,135 cm, nên lưới vẫn 11386 × 13622 ở ô gốc. Không đo lại 8 luồng: lưới và đường chạy của e2e đo (Tạo Ortho lại khi có mô hình trong phiên) như T035.
  - **Bản của mọi bộ giải mã đi bằng transfer** (rà sau bff5687): trước đó chỉ bộ cuối nhận chính `projection` bằng transfer; các bộ khác nhận `projection.slice()` gửi không transfer, nên luồng nhận bản chép còn lát trên trang sống tới khi surface() trả về (closure của `call()` giữ `message`), qua cả bước raster cuối lúc bộ nhớ đỉnh. Từ 6 luồng, trang giữ thêm một bản bề mặt cho mỗi bộ giải mã không phải bộ cuối mà ngân sách không tính (64,5 MB ở 8 luồng). Nay mọi bản đều transfer; các lát cắt trước khi bộ cuối nhận `projection` (`call()` gửi ngay, theo thứ tự bộ giải mã), và trang không đọc lại `projection` hay lát nào. Ngân sách và lưới không đổi nên không đo lại. Unit: surface() với worker giả ở 6 luồng, `z` của cả hai bộ giải mã đã tách sau khi gửi; trên bff5687 bản của bộ đầu còn 6400 byte.
- **Unit:** report.json sau `dropOrtho` qua được `parseResult`, chỉ liệt kê sparse.zip, dsm.tif, dsm.png, mã SHA-256 khớp từng tệp, không còn `orthoGrid` và `orthoPixels`; bộ tệp là chính Map cũ. Ngân sách: Tiết kiệm giữ thêm đúng 4 byte mỗi ô DEM và ra 6443 × 7546; 8 luồng trên DEM của nó vẫn 11386 × 13622 ở ô gốc; 16 luồng với DEM 10⁸ ô giữ thêm 20 × 10⁸ byte.
- **e2e wasm:** sau lần Tạo Ortho lại của T032, tắt rồi bật Tự lưu, Tạo Ortho lại: Bình đồ phải đóng, rồi Dừng. Xuất… không còn nút ortho.png, ortho.tif; report.json tải về không có ortho.* và `orthoGrid`, mỗi tệp nó liệt kê tải về đúng SHA-256. Các bước sau của e2e (Tạo Ortho đổi chất lượng dùng lại DEM) vẫn đạt.
- **e2e wasm trên b22baa6 (trước khi sửa):** hỏng ở bước trên ("Bình đồ stayed open with Tự lưu on again"). Trên bản sửa đạt cả e2e.

### Đo lại Tiết kiệm sau T037 (20/12, 01:47–02:07)
Điều kiện như mục T033, T035: i7 dùng chung với production, ảnh đọc tại chỗ trong `/dev/shm`, Chromium headless `--disable-gpu`, ngữ cảnh mặc định của Playwright, `nice -n 10`, `flock`. Bộ đo `tools/flycam/ortho_quality.py` 643d9bd và `e2e/flycam.ortho.mjs` của nhánh; bản dựng từ checkout b22baa6 cộng T037. Đo `--like` gốc main 6c5a747 lần 1 (`main-low/low-base.json` lưu ở `~/ov/wt/flycam-118-ghep-q-m4`), nên "main cùng cửa sổ" là main trên đúng các cửa sổ nhánh đo được. 8 luồng không đo lại (lưới không đổi, mục trên).

| | main 6c5a747 (mục T033, T035) | nhánh T035 (lưới cũ) | nhánh T037 |
|---|---|---|---|
| Lưới Ortho | 6783 × 7944, 1,94 cm/px | 6783 × 7944, 1,94 cm/px | **6443 × 7546, 2,05 cm/px** |
| Tạo Ortho, giây (3 lần) | 49,8 | 135,1 | **126,8** (126,53 / 126,77 / 126,91), tải 1,29 / 0,87 / 0,77 |
| RSS trước / đỉnh khi Tạo Ortho | 476–490 / 1590 MiB | 479–488 / 1800 MiB | 474–484 / **1671** (1668 / 1671 / 1600) MiB |
| Chạy tự động: thời gian, RSS đỉnh | 393 s, 3985 MiB | 474 s, 3975 MiB | 466 s, 4010 MiB |
| Cửa sổ đo được | 35 | 21 | 27 |
| Độ nét trung vị / main cùng cửa sổ | 0,804 | 0,717 / 0,779 (0,921) | **0,704 / 0,733 (0,960)** |
| Cửa sổ phẳng: mảng sai màu | 1: 3,514 m² | 1: 0 m² | **1: 0 m²** |
| Bậc sáng ở đường nối, trung vị | (không có nhãn) | 2,78 (39 đường nối) | **4,29** (50 đường nối) |
| Vùng có màu | 45,2% | 92,34% | 92,34% |

- 3 lần Tạo Ortho ra cùng tóm tắt ortho_quality.
- DEM như gốc (3967 × 4646, phủ 45,2%), e2e đã kiểm.
- **Cửa sổ:** nhánh T037 đo được thêm 6 cửa sổ mà T035 không đo được (MAX_0124 ×3, MAX_0049, MAX_0107, MAX_0167). Còn 8 cửa sổ main đo được mà nhánh không đo được: MAX_0085 ×4 ("scale off", như T035) và MAX_0164 ×4 (ECC 0,44). e2e vì vậy kết thúc bằng "lost windows the base measured", như các lượt trước.
- **Trên 21 cửa sổ T035 đo được:** độ nét 0,725 (T035 0,717, main 0,779); bậc sáng 3,51 trên 40 đường nối (T035 2,78 trên 39).
- **Bậc sáng từng cửa sổ dao động mạnh** giữa hai lưới: cùng cửa sổ, một đường nối đổi từ 0,9 lên 5,4, đường khác từ 26,2 xuống 2,7. Ô đổi 5% thì nhãn khối (15 ô, nay 30,7 cm thay cho 29,2 cm) chia lại, nên tập đường nối và ảnh hai bên đổi. Dải trộn rộng hơn chút theo mét, không hẹp hơn. Phép đo bậc sáng dùng dải 0,2 m theo mét, không theo ô.
- **Đoạn đường có xe** (`road-car.png` của lần 1): mặt đường sạch, không mảng cỏ; xe liền, kính và cốp rõ; người trên đường rõ; cây phía trên bên trái ra hình cây.

### Kết luận theo SC sau T037
- **SC-1181:** đạt. Tiết kiệm ô 2,05 cm/px ≤ 2,5, nguồn 5.472 px, RSS đỉnh 1671 MiB ≤ 2,5 GiB. 8 luồng như T035 (1,135 cm/px).
- **SC-1182:** đạt. Tiết kiệm 0,704 so với 0,733 của main trên 27 cửa sổ chung, thấp hơn 4,0% (giới hạn 10%). 8 luồng như T035 (thấp hơn 3,6%).
- **SC-1183:** đạt. Tiết kiệm 0 m² so với 3,514 m², đoạn đường có xe sạch. 8 luồng như T035.
- **SC-1184: Tiết kiệm không đạt.** 4,29 trên 50 đường nối (3,51 trên 21 cửa sổ của T035), giới hạn 3. Mục T035 đã ghi số Tiết kiệm sát mức và có thể vượt 3 khi tập cửa sổ đổi; lưới mới vượt. 8 luồng như T035 (1,74, nhận ≤ 3,29). Cần chủ dự án quyết định: làm T036 (bù sáng theo ảnh, dải trộn rộng hơn) trong đợt này, hoặc nhận mức đo ở Tiết kiệm như đã nhận ở 8 luồng.
- **SC-1185:** đạt. Tiết kiệm 126,8 s = 2,1 phút ≤ 15 phút. 8 luồng như T035.
- **SC-1186:** T037 không đổi phần lưu và chạy tiếp; e2e wasm (resume) đạt trong verify.
- Số Tiết kiệm ở các mục T033, T035 là của lưới cũ 6783 × 7944.

### Còn lại sau T037
- **SC-1184 Tiết kiệm** (mục trên): chờ chủ dự án, hoặc T036.
- **T034:** ORTHO_CELL_BYTES chưa đo lại. Tạo Ortho Tiết kiệm nay thêm khoảng 1,2 GiB (1671 MiB đỉnh, 480 MiB trước) so với ngân sách 1 GiB.
- **Báo cáo đã cắt** (sau khi thả bình đồ) còn cảnh báo về Ortho và thời gian bước ortho của lượt trước.
- Các mục còn lại sau T035 không đổi.
- **Tệp đo T037** ở `~/ov/wt/flycam-118-ghep-q-t037` trên i7, không commit.

### Sửa theo rà PR #93 lượt ba (T038)
Rà PR #93 sau d58ba71 nêu ba lỗi quan trọng. Cả ba đều đúng khi đọc lại mã.

- **Thả bình đồ cả khi lượt chạy không làm Ortho (T032, T037).**
  - HostedFlycam.tsx đoán trước theo `launch` và `outputs.includes('ortho')`. Nhưng processBrowser chỉ làm Ortho khi `profile.stage === 'full'` và `geo.fit.epsg` có; Thiết lập đặt `stage: 'align'` mà giữ `outputs`. Vì vậy Chạy tự động chỉ căn ảnh, và mở bản tự lưu đã xong (chỉ đọc kết quả đã lưu), cũng thả bình đồ. Sau Dừng hay căn ảnh lỗi, bình đồ mất không vì gì.
  - Sửa ở gốc: HostedFlycam đưa hàm thả cho processBrowser, processBrowser đưa cho surface(). surface() gọi nó sau DEM và ngân sách Ortho (ngân sách có thể dừng lượt chạy), ngay trước bề mặt chiếu, các ô Ortho khôi phục và ô đầu tiên. Bình đồ cũ vẫn đi trước khi Ortho mới chiếm bộ nhớ (giới hạn 2 GiB Blob của Chrome, mục T032). `dropOrtho` và report.json dựng lại như T037.
  - Lượt chỉ căn ảnh, mở bản tự lưu đã xong (trả về trước surface()), không có hệ tọa độ, mốc không đạt, Dừng hoặc lỗi trước bước Ortho: giữ bình đồ. Dừng hoặc lỗi trong bước Ortho: mất bình đồ trong phiên như T032, bản tự lưu cũ còn giữ.
- **Nhãn khối cũ trong e2e flycam.ortho.mjs (SC-1184).** Tệp `<cấu hình>-<lần>-labels.json` chỉ được ghi khi trang có nhãn, mà `existsSync` nhận cả tệp của lần gọi trước còn trong `<out>`. Sửa: xoá `labels.json` và `labels.tif` của lần đó ngay trước khi ghi.
- **Ngân sách Ortho vượt nửa bộ nhớ (FR-1181).**
  - Phần ảnh được tính như ảnh có trọn một phần tư bộ nhớ, trong khi `held` cộng thêm bản bề mặt của mọi bộ giải mã. DEM lớn và từ 2 bộ giải mã thì `held` vượt nửa bộ nhớ và số ô nằm ở mức sàn 1 triệu. Ví dụ 2048 MiB, 6 luồng (2 bộ giải mã), ảnh 5472 × 3648, DEM 70 triệu ô: `held` 1,097 GB > 1 GiB.
  - Sửa: trừ bản bề mặt (4 × bộ giải mã × số ô bề mặt) trước, ảnh lấy tối đa nửa phần còn lại. Bỏ mức sàn 1 triệu ô: còn ít hơn thì ô Ortho nới thêm (Nhật ký đã ghi "Đã nới ô Ortho theo bộ nhớ"); không còn ô nào thì lượt chạy dừng với "Không đủ bộ nhớ … cho Ortho", trước khi thả bình đồ.
  - Ví dụ trên nay: nguồn 0,45, `held` 817 MB, 18,3 triệu ô, vừa đúng nửa bộ nhớ.
  - **Lưới helenenschacht không đổi, không đo lại.** Tiết kiệm (1 bộ giải mã, DEM 18,43 triệu ô): bản bề mặt 73,7 MB, phần ảnh tối đa (1 GiB − 73,7 MB)/2 = 500 MB, ảnh đủ cỡ cần 319 MB, nên nguồn vẫn 5472 px, `held` vẫn 393,1 MB, lưới vẫn 6443 × 7546 ở 2,05 cm. 8 luồng (2 bộ giải mã, tối đa 4 khung, DEM 16,12 triệu ô): bản bề mặt 129 MB, phần ảnh tối đa 2,083 GB, ảnh đủ cỡ cần 1,597 GB (đủ tới 5,5 khung), lưới vẫn 11386 × 13622 ở ô gốc 1,135 cm. Số SC của mục T037 (Tiết kiệm) và T035 (8 luồng) giữ nguyên.
- **Unit:** surface() với worker giả thả bình đồ đúng một lần, sau hai lớp DEM và trước bề mặt chiếu, và không thả khi chỉ làm DEM; processBrowser Chạy tự động chỉ căn ảnh không thả. Ngân sách: ví dụ trên vừa nửa bộ nhớ với nguồn thu nhỏ; DEM 110 triệu ô còn dưới 1 triệu ô thì nới ô (lưới hẹp dưới 1000 ô); DEM 200 triệu ô báo lỗi; 16 luồng với DEM 10⁸ ô cho ảnh đúng nửa phần còn lại. Trên d58ba71, unit ngân sách và unit surface() hỏng; unit chỉ căn ảnh đạt cả trên d58ba71, vì khi đó việc thả nằm trong HostedFlycam.
- **e2e wasm:** sau lần Tạo Ortho lại của T032, tắt rồi bật Tự lưu, Tạo Ortho (cả chuỗi chạy lại), Dừng lúc Tìm điểm: Bình đồ không đóng, Xuất… còn ↓ ortho.png. Tắt bật Tự lưu lần nữa, Tạo Ortho: khi Bình đồ đóng, trang bấm Dừng ngay (bước Ortho của bộ ảnh e2e chỉ khoảng 0,8 s), rồi kiểm Xuất… và SHA-256 như T037. Trên d58ba71 e2e hỏng ở "Bình đồ closed for a run stopped before its Ortho"; trên bản sửa đạt cả e2e.
- **Còn lại:** mở bản tự lưu đã xong khi đang hiện bình đồ khó tới được trên giao diện (danh sách bản tự lưu chỉ hiện ở trang đầu, khi chưa có ảnh), nên không có e2e; mã trả về trước surface(). SC-1184 Tiết kiệm (4,29) vẫn chờ chủ dự án, như mục T037.

### Sửa theo rà PR #93 lượt bốn (T039) và đo lại byte mỗi ô Ortho (T034)
Rà PR #93 sau 68940d4 nêu hai lỗi quan trọng. Điểm thứ ba (cửa sổ có MAD > 0,5 m bị bỏ rồi lấp lại) là lệch FR-1183 chủ dự án đã nhận (mục T035), không đổi mã.

- **Hỏi trước khi Tạo Ortho mới bỏ bình đồ đang hiện (T039).**
  - Từ T032, T038, lượt dựng Ortho mới thả bình đồ đang hiện ngay trước bề mặt chiếu, để không vượt 2 GiB Blob của Chrome. Dừng hoặc lỗi trong bước Ortho thì bình đồ cũ mất, mà trước khi chạy không có gì báo.
  - Sửa: `web()` trong HostedFlycam.tsx hỏi một lần lúc bấm, bằng `confirm()` như "Đóng bộ ảnh chưa lưu?": "Tạo Ortho mới sẽ bỏ bình đồ đang hiện để đủ bộ nhớ. Nếu dừng hoặc lỗi giữa chừng thì bình đồ cũ mất. Xuất bình đồ trước nếu cần giữ. Tiếp tục?". Hủy thì không chạy, không thả gì. Việc thả của T032, T038 và ngân sách bộ nhớ không đổi.
  - Hỏi khi kết quả đang hiện có ortho.png và lượt chạy có thể làm Ortho: Tạo Ortho…, hoặc Chạy tự động với `stage: 'full'` và sản phẩm có Ortho (cùng điều kiện processBrowser dùng để gọi surface() làm Ortho).
  - Không hỏi khi:
    - Lượt chạy không làm Ortho: Căn ảnh, Dựng điểm dày, Tạo DEM, Chạy tự động chỉ căn ảnh hoặc sản phẩm không có Ortho. Mở bản tự lưu đã xong cũng không hỏi.
    - Bản tự lưu đang nối giữ đúng kết quả đang hiện, và lượt chạy cùng chất lượng. Tức là Tự lưu bật, kết quả đang hiện là của lượt đã lưu xong vào bản tự lưu đó (HostedFlycam ghi mã báo cáo của nó, kể cả khi mở bản đã xong; lượt mới nào cũng xoá), và `changedParts` rỗng. Khi đó begin() không xoá phần nào; DEM dùng lại nên surface() không ghi đè phần `result`; Chạy tiếp dựng lại đúng Ortho đó từ DEM và các ô đã lưu (kết quả xác định, SC-1186). Đổi chất lượng thì begin() xoá `ortho:` (và `result` khi đổi DEM), nên hỏi.
  - Giới hạn:
    - Bản tự lưu đó, khi lượt chạy đã bắt đầu, chỉ còn mở lại bằng Chạy tiếp (begin() đánh dấu chưa xong), không bằng "Mở kết quả đã lưu".
    - Sau khi tắt rồi bật Tự lưu, bản tự lưu cũ có thể vẫn còn, nhưng trang không nối với nó nữa, nên vẫn hỏi.
    - Lượt dừng trước bước Ortho thì bình đồ còn, lượt sau vẫn hỏi lại. Hỏi dư thay vì hỏi thiếu.
- **e2e wasm (T039):**
  - Sau "Mở kết quả đã lưu", Tạo Ortho lại cùng chất lượng (bước T032): không có hộp thoại nào.
  - Tắt rồi bật Tự lưu, Tạo Ortho: hỏi đúng câu trên. Hủy: không có thanh tiến độ, Bình đồ còn mở, bình đồ không bị thả, số bản tự lưu không đổi.
  - Bấm lại và Đồng ý: chạy như T038 (Dừng lúc Tìm điểm, Bình đồ còn). Lượt Tạo Ortho sau đó của T037, T038 cũng Đồng ý. Các lượt sau nữa không còn bình đồ đang hiện, nên cả e2e hỏi đúng 3 lần.
  - Trên 68940d4 e2e mới hỏng ở "Tạo Ortho over the shown Ortho did not ask" (0 hộp thoại thay cho 1). Trên bản sửa đạt cả e2e.
- **e2e flycam.ortho.mjs** chạy với Tự lưu tắt, nên từ lần Tạo Ortho thứ nhất đã hỏi: e2e nay đồng ý mọi hộp thoại. Một lượt Tiết kiệm (Chạy tự động rồi 1 lần Tạo Ortho) trên bản sửa đạt: Ortho 126,9 s, đỉnh 1.669 MiB, lưới 6443 × 7546.
- **Các e2e khác không đổi:** flycam.local.mjs đã đồng ý mọi hộp thoại. quick, resume, workbench, viewer, S3 không Tạo Ortho khi đang hiện bình đồ (quick nạp lại trang hoặc thêm ảnh trước mỗi Chạy tự động).

- **Đo lại byte mỗi ô Ortho (T034), 20/12 04:58–05:42.**
  - Cách đo như mục "Đo byte mỗi ô Ortho", bản dựng 68940d4. Script đo riêng không commit (`~/ov/wt/flycam-118-ghep-t034` trên i7). Tắt Tự lưu, Tùy chỉnh, Chạy tự động sản phẩm GPS, rồi Tạo Ortho nhiều lần trên cùng DEM với Độ phân giải Ortho khác nhau, nghỉ 60 s trước mỗi lần. Trước mỗi lần đặt lại VmHWM của renderer. Tăng = VmHWM − VmRSS lúc trước.
  - i7, helenenschacht trong `/dev/shm`, Chromium headless `--disable-gpu`, `nice -n 10`, `flock`. 8 luồng: trang chạy 6 luồng, 2 bộ giải mã, DEM 3671 × 4392. Tiết kiệm: 2 luồng, 1 bộ giải mã, DEM 3967 × 4646.

| Cấu hình | Độ phân giải | Lưới (ô) | Ô Ortho | Trước, MiB | Đỉnh, MiB | Tăng, MiB | Ortho, giây |
|---|---|---|---|---|---|---|---|
| 8 luồng | Nhanh | 2847 × 3406 (9,70 triệu) | 4,54 cm | 492 | 1.196 | 704 | 59,5 |
| 8 luồng | Cân bằng | 5693 × 6811 (38,78 triệu) | 2,27 cm | 531 / 491 | 1.566 / 1.505 | 1.035 / 1.014 | 77,9 / 78,8 |
| 8 luồng | Cao | 11386 × 13622 (155,10 triệu) | 1,135 cm | 754 / 756 | 4.203 / 4.152 | 3.449 / 3.396 | 185,1 / 184,3 |
| Tiết kiệm | Nhanh | 2999 × 3512 (10,53 triệu) | 4,40 cm | 475 / 483 | 824 / 835 | 349 / 352 | 89,8 / 90,1 |
| Tiết kiệm | Cao (nới theo bộ nhớ) | 6443 × 7546 (48,62 triệu) | 2,05 cm | 480 / 482 | 1.469 / 1.547 | 989 / 1.065 | 126,4 / 126,5 |

  - **Độ dốc 8 luồng,** Cân bằng tới Cao như lượt đo của main: (3.422,5 − 1.024,5) MiB / 116,3 triệu ô = **21,6 byte mỗi ô** (main 13,06). Phần cố định khoảng 225 MiB. Nhanh tới Cân bằng chỉ 11,6 byte mỗi ô: phần tăng không thẳng theo số ô.
  - **Độ dốc Tiết kiệm,** Nhanh tới Cao: **18,6 byte mỗi ô**, phần cố định khoảng 163 MiB.
  - **Phần cố định** đo được nhỏ hơn `held` của ngân sách (Tiết kiệm 375 MiB; 8 luồng 1.646 MiB với 4 khung). Một phần độ dốc là khung ảnh: khung vẽ và phần ảnh nhỏ theo `cam` khi ô thô hơn ô gốc, nên lớn dần theo số ô, trong khi `held` đã tính khung đủ cỡ. Lượt đo của main cũng có phần này.
  - **Nửa bộ nhớ ở lưới hiện tại:** 8 luồng tăng 3.396–3.449 MiB ≤ 4.096 MiB. Tiết kiệm tăng 989 và 1.065 MiB so với 1.024 MiB: một lần vượt. Ở các lượt này Tạo Ortho đổi Độ phân giải, nên trang bỏ cả kết quả đang hiện lúc bấm, và phần nhả ra trong lúc chạy làm số tăng nhỏ đi. Lượt Tạo Ortho cùng chất lượng của e2e flycam.ortho trên bản sửa (trang giữ mô hình và DEM đang hiện): trước 475, đỉnh 1.669 MiB, tăng 1.194 MiB, như T037.
  - **Dừng, ORTHO_CELL_BYTES giữ 14.** Làm tròn lên độ dốc 8 luồng ra 22 byte. Với 22 byte, Tiết kiệm còn 30,94 triệu ô, ô Ortho khoảng 2,56 cm/px (lưới khoảng 5139 × 6019), vượt 2,5 cm/px của SC-1181. Từ 21 byte (2,51 cm) đã vượt; tối đa 20 byte (2,45 cm). Rà yêu cầu: lưới mới làm hỏng SC khác thì dừng và báo, không lách. Vì vậy lưới, unit ngân sách và số SC không đổi.
  - **Chủ dự án chọn một trong ba:**
    - 22 byte, nhận Tiết kiệm khoảng 2,56 cm/px (đổi SC-1181).
    - 19 byte theo độ dốc Tiết kiệm. Tiết kiệm khoảng 2,38 cm/px. 8 luồng nới từ 1,135 lên khoảng 1,22 cm/px nếu có 4 khung, vẫn ≤ 1,5. Phải đo lại SC-1181 tới SC-1185 ở cả hai cấu hình.
    - Giảm bộ nhớ mỗi ô của bước Ortho trước, rồi đo lại. Ví dụ trang nhả phần ảnh của các dải trước bước raster.
- **Còn lại sau T039:**
  - **T034:** chờ chủ dự án chọn (mục trên).
  - **SC-1184 Tiết kiệm (4,29):** vẫn chờ chủ dự án, như mục T037.
  - **Cửa sổ có MAD > 0,5 m** bị bỏ rồi lấp lại (lệch FR-1183 đã nhận). Mép mái và tán cây có thể lệch chỗ. Các cửa sổ chỉ nhánh không đo được còn MAX_0085 ("scale off") và MAX_0164 (ECC 0,44). Để cho spec sau.
  - **Tệp đo T034** ở `~/ov/wt/flycam-118-ghep-t034` trên i7, không commit.

### Sửa theo rà PR #93 lượt năm (T044)
Rà PR #93 sau 21dfb57 nêu một lỗi, đúng khi đối chiếu mã. Số T044 vì T040–T043 đã thuộc cụm do.

- **Lỗi:** `dropShown` (surface() gọi ngay trước khi dựng Ortho mới; T032, T037, T038, T039) gọi `result()` với Run mới và báo cáo mới, cùng `report.id`. FlySpace dùng `renderer: 'always'` và các khung tài liệu có key `report.id`, nên khung không gắn lại, nhưng effect của PointView (`[run, r, flat]`) và RasterView (`[run, name, …]`) chạy lại. Mô hình 3D tạo cloud.worker mới, đọc lại cloud.ply (tới `pointBudget` điểm) và dựng bộ đệm GPU mới. Bề mặt mở lại tiles.worker và các luồng phụ giải mã GeoTIFF. Tốn thêm bộ nhớ và CPU đúng lúc việc thả cần nhả bộ nhớ.
- **Sửa:** các khung chạy lại theo thứ chúng đọc, không theo Run.
  - PointView: `r.points`, `r.cameras`, tệp cloud.ply (`run.files.get('cloud.ply')` khi báo cáo có cloud.ply) và chế độ Canvas 2D. Khung Canvas 2D (`Flat`): `r.points`, `r.cameras`.
  - RasterView: tệp `<lớp>.png`, `<lớp>.tif`, tên lớp, `gsd` và `width` của lưới.
  - `dropOrtho` giữ nguyên Map tệp (chỉ xoá `ortho.*`) và mảng điểm mẫu, tâm chụp của báo cáo, nên Mô hình 3D và Bề mặt giữ những gì đã nạp. dropOrtho và dropShown không đổi: báo cáo cũ vẫn để nguyên cho lượt mới dùng lại DEM (`last`, T037).
- **Vẫn như trước:**
  - Bình đồ đóng khi thả: khung chỉ có khi còn ortho.png.
  - Kết quả mới (processBrowser, Mở kết quả, bản tự lưu, desktop) có mã báo cáo mới và tệp mới, nên khung gắn lại và nạp lại.
  - Các khung khác không có effect theo Run: Báo cáo, Xuất sản phẩm, Publish, Tham chiếu. `aligned` (useMemo theo run) chỉ dựng lại một Set nhỏ.
- **e2e wasm:** trang đếm luồng nền cloud.worker và tiles.worker (`page.on('worker')`).
  - Bước T038 (Tự lưu tắt bật, Tạo Ortho, Dừng ngay khi Bình đồ đóng): trước khi bấm, khung Mô hình 3D và Bề mặt đang gắn. Tới hết phần kiểm SHA-256 sau Dừng, không có luồng nền mới.
  - Tạo Ortho Cao ngay sau: Bình đồ bật lại và số luồng nền tăng, tức kết quả mới vẫn nạp lại các khung.
  - Trên 21dfb57 e2e mới hỏng ở "the model or DEM pane loaded again when Bình đồ closed" với 5 luồng nền mới (69 thay cho 64): khớp một cloud.worker và một tiles.worker cùng 3 luồng phụ giải mã GeoTIFF trên máy 8 luồng. Trên bản sửa đạt cả e2e.
- **Còn lại sau T044:** T034 và SC-1184 Tiết kiệm (4,29) vẫn chờ chủ dự án, như mục T039.

### 20/12/2026 · T023, T034, T036, T045 và T046
Đo trên Chromium với 176 ảnh helenenschacht, cấu hình 960 px, 2 luồng, 2048 MiB. Mốc cde83c8 và bản thử đều căn được 176 ảnh. RSS đỉnh chuỗi tự động từ 4011 xuống 1710 MiB. Thời gian tường lần lượt 466,4 và 485,5 giây. SHA-256 của cloud.ply, DSM và DTM khớp. Lưới Ortho 6443 × 7546, 2,046 cm/px. Lượt dựng lại đầu tiên từ 126,94 xuống 126,50 giây, RSS từ 1668 xuống 1257 MiB. Đóng các worker chiếu trước khi xuất, áp trần 22 byte/ô cho pha xuất riêng. Mức 14 chỉ dùng cho pha chiếu cộng chi phí ảnh và bề mặt.

Dải trộn từ 3 × 3 sang 7 × 7 khối. METHOD 4, cùng vị trí của cde83c8, 47/48 cửa sổ đo được (MAX_0115 dịch 2,72 m ở một cửa sổ), 78 đường nối. Bậc sáng trung vị 3,438 → 2,647. Độ nét 0,6871 → 0,6818. Trên tập tham chiếu 6c5a747 trước đây còn 26 cửa sổ, 49 đường nối, bậc sáng 3,616, chưa đạt 3. Không coi hai tập là tương đương. Kiểm tra vùng 8,8 m quanh 610847,77 / 5277713,26 EPSG:32633 không thấy đốm cỏ trên nóc xe hay mặt đường. Không suy rộng cho mọi ảnh. T036 còn mở cho tập tham chiếu cũ.

Các số trên đo trước khi sửa mức thu nhỏ TIFF và thêm dấu phiên bản vào báo cáo. T046 giữ nguyên pixel toàn cỡ, chỉ đổi alpha và trọng số RGB ở các mức thu nhỏ. Bình đồ cũ mở từ bộ nhớ vẫn giữ ảnh gốc của lần xuất đó. Muốn áp dụng ghép mới, dùng Tạo Ortho, các ô trước phiên bản 6 không được dùng chung.
