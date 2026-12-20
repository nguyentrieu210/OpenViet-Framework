# SPEC 118: Flycam bình đồ rõ nét, không lốm đốm

- **Phản hồi của người dùng ngày 19/12/2026, sau khi SPEC 117 lên openvietgis.cloud:** bình đồ (Ortho) của bản web "chất lượng kém quá trời". Ảnh chụp kèm theo cho thấy bình đồ vỡ hạt và mặt đường bê tông dính nhiều mảng cỏ.
  - Bộ ảnh: helenenschacht của OpenDroneMap (Autel Evo II Pro RTK, 176 ảnh 5472×3648, chụp thẳng đứng, có GCP).
  - Báo cáo xử lý của lượt chạy đó:
    - Căn ảnh 960 px, Điểm dày 960 px, Nguồn Ortho 960 px.
    - DEM và Ortho đều 1808 × 2248 ô, 0,066 m/px. DEM phủ 57,5%.
    - Cấu hình 2 luồng, 2048 MiB.
- **Nguyên nhân đã đối chiếu trong mã main 85178bb** (chi tiết ở research.md):
  1. **Ortho lấy màu từ ảnh cỡ điểm dày.**
     - Chất lượng mặc định `original` là `{dense: 0, dem: 1, ortho: 1}`, nên Ortho dùng `denseCam`, tức camera cỡ ảnh căn: 960 px ở cấu hình Tiết kiệm (surface.ts:127).
     - Ảnh gốc 5472 px cho ô khoảng 1,2 cm, nhưng bình đồ ra 6,6 cm.
     - Tùy chọn "Theo ảnh gốc" cũng bị chặn ở 3.200 px.
  2. **Lấy màu theo cách cũ.**
     - `legacy = !quality.dense && quality.ortho !== 0` (surface.ts:206) đúng với thiết lập mặc định. Vì vậy lượt chạy mới cũng lấy điểm ảnh gần nhất, không nội suy (ortho.worker.ts:149-153).
     - Ảnh được thu nhỏ với chất lượng mặc định của canvas (ortho.worker.ts:74).
     - Nhánh này vốn chỉ để chạy tiếp các lượt dở từ trước SPEC 116.
  3. **Mỗi ô lấy màu từ một ảnh, chọn riêng lẻ, trên một bề mặt nhiễu.**
     - Ảnh được chọn là ảnh có ô đó nằm xa mép ảnh nhất, sau khi chia cho chiều sâu (ortho.worker.ts:146-148).
     - Không hoà trộn giữa các ảnh, không kiểm tra vật che khuất.
     - Cao độ lấy theo ô DEM gần nhất, không nội suy (ortho.worker.ts:131, 138).
     - DEM chỉ qua lọc trung vị 3×3 và lấp lỗ cách giá trị trong vòng 8 ô (dense.worker.ts `filter`).
     - Mặt đường ít vân nên điểm dày ở đó nhiễu. Hai ô kề nhau lấy từ hai ảnh khác nhau, mỗi ảnh nhìn vào một chỗ lệch, nên mặt đường dính mảng cỏ.
- **Mục tiêu:** bình đồ bản web đạt độ nét gần ảnh gốc và sạch như Agisoft Metashape trên cùng bộ ảnh:
  - không vỡ hạt;
  - không mảng sai màu trên mặt phẳng;
  - không lộ đường nối giữa các ảnh.
- **Ràng buộc:**
  - **Sản phẩm cao độ giữ nguyên.** DSM và DTM xuất ra vẫn như SPEC 116. Bề mặt dùng để chiếu ảnh là lớp nội bộ riêng của Ortho, không xuất ra.
  - **Không thêm thư viện.** Chỉ dùng worker, OffscreenCanvas, `createImageBitmap` và `CompressionStream`/`DecompressionStream` có sẵn trong trình duyệt.
  - **Chỉ đổi đường xử lý trong trình duyệt** (web và Flycam nhúng trong Framework). Lõi native của bản Windows ngoài phạm vi.
  - **Giữ chạy tiếp và bộ nhớ:**
    - Chạy tiếp vẫn như SPEC 116 FR-1166: ô 256, ô xong được lưu.
    - Bộ nhớ theo `memoryMiB` của cấu hình.
  - **Bố cục SPEC 115 giữ nguyên.** Chỉ đổi nghĩa các lựa chọn "Độ phân giải Ortho" và dòng báo cáo Ortho.

## Câu chuyện người dùng

### US1 – Bình đồ rõ như ảnh gốc (P1)
1. Kỹ sư chạy Chạy tự động với thiết lập mặc định.
2. Bình đồ lấy màu từ ảnh gốc. Phóng to thấy rõ vạch sơn, mép đường, nóc xe.
3. Báo cáo ghi Nguồn Ortho theo cỡ ảnh gốc và cỡ ô Ortho thật.

### US2 – Không lốm đốm, không lộ đường nối (P1)
- Mặt đường, sân bê tông và mái nhà liền màu, không dính mảng cỏ hay mảng của vật bên cạnh.
- Chỗ chuyển từ ảnh này sang ảnh khác không thấy vết hay bậc sáng.

### US3 – Máy yếu vẫn chạy (P1)
- Ở cấu hình Tiết kiệm (2 luồng, 2048 MiB), Ortho vẫn lấy màu từ ảnh gốc.
- Ô được nới theo bộ nhớ, có cảnh báo, và không hết bộ nhớ.

### US4 – So với Agisoft (P2)
Có bình đồ Agisoft xuất từ cùng bộ ảnh thì một lệnh đo cho cùng bộ chỉ số cho cả hai bình đồ.

### Trường hợp biên
- DEM thiếu nhiều: phủ 57,5% như lượt phản hồi.
- Vật cao che mặt đất: nhà, cây, xe.
- Ảnh nghiêng, và ảnh lệch phơi sáng giữa các lượt bay.
- Bản tự lưu từ SPEC 116 hoặc 117 có ô Ortho dở làm theo cách cũ.
- Ảnh bị đổi trong lúc chạy.
- Bộ nhớ thấp, hoặc lưới vượt 16.000 ô mỗi cạnh.
- Dừng giữa bước Ortho.
- Một ô chỉ có một ảnh nhìn thấy, hoặc không ảnh nào thấy.

## Yêu cầu

FR-1181: Ortho lấy màu từ ảnh gốc đủ cỡ.
- **Lấy màu:**
  - Mọi mức "Độ phân giải Ortho" đều giải mã ảnh gốc. Bỏ trần 3.200 px.
  - Ảnh được thu nhỏ chỉ khi ô Ortho to hơn ô gốc của ảnh, và thu nhỏ bằng bộ lọc chất lượng cao.
- **Ô gốc:** bằng chiều sâu trung vị của vùng chụp chia cho tiêu cự gốc.
- **Ô Ortho theo lựa chọn:** Cao bằng ô gốc ×1, Cân bằng ×2, Nhanh ×4. Mặc định là Cao.
- **Khi phải nới ô:** ô được nới khi vượt ngân sách bộ nhớ hoặc vượt 16.000 ô mỗi cạnh. Khi đó có cảnh báo như hiện nay.
- **Ngân sách bộ nhớ:** số byte mỗi ô lấy từ đo thật (đỉnh bộ nhớ của bước Ortho), thay cho hằng 72 hiện nay. Cách đo ghi trong research.md.
- **Mỗi dải chiếu chỉ nhận phần ảnh nó cần,** cắt theo vùng chiếu của dải, để lượng ảnh đang giữ không nhân lên theo số dải.
- **ortho.tif:**
  - Nén Deflate theo ô 256, dùng `CompressionStream`.
  - Trình đọc trong ứng dụng (`readTiff`, xem bình đồ, mở lại kết quả) đọc được cả tệp nén lẫn tệp không nén cũ.
- **Báo cáo:**
  - Nguồn Ortho bằng cỡ ảnh gốc.
  - Ô Ortho theo cm/px. Nếu đã nới ô thì ghi lý do.
- **Dự án và kết quả cũ:**
  - Lưu `ortho: 0` ("Theo ảnh gốc") thì đọc thành Cao.
  - Lưu `ortho: 1`, `2` hay `4` thì giữ nguyên số, nhưng tính theo ô gốc.
  - Kết quả đã xong không đổi cho tới khi chạy lại Ortho.

FR-1182: Mọi lượt Ortho mới lấy màu bằng nội suy.
- **Bỏ nhánh lấy điểm gần nhất** và cờ `legacy`. Màu lấy bằng nội suy song tuyến như `sampleColor`.
- **Ô Ortho đã lưu ghi kèm phiên bản thuật toán.** Khi chạy tiếp mà gặp ô của phiên bản khác:
  - bỏ các ô đó và tính lại toàn bộ Ortho;
  - DEM vẫn dùng lại;
  - Nhật ký ghi "Ortho tính lại theo cách mới".

FR-1183: Bề mặt chiếu ảnh riêng cho Ortho, dựng từ DSM.
- **Bỏ ô nhiễu:** bỏ ô lệch khỏi trung vị lân cận (cửa sổ khoảng 1 m) quá max(0,3 m, 3 × 1,4826 × MAD).
  - Cửa sổ có MAD > 0,5 m bị bỏ cả rồi lấp như lỗ: trên mặt đường ít vân DSM chỉ có nhiễu, trung vị cũng nằm trong nhiễu. Chủ dự án nhận lệch này ngày 19/12/2026 (research.md mục 4).
- **Lấp lỗ:**
  - Lấp mọi lỗ nằm trong vùng có ảnh phủ, bằng nội suy nhiều mức. Không chỉ các lỗ trong vòng 8 ô.
  - Ngoài vùng ảnh phủ thì để trống.
- **Làm mượt:** bán kính khoảng 0,3 m, giữ đúng mặt phẳng nghiêng.
- **Khi chiếu:** nội suy song tuyến cao độ tại tâm từng ô Ortho.
- **DSM và DTM xuất ra không đổi.**

FR-1184: Kiểm tra che khuất.
- **Bản đồ chiều sâu:** mỗi ảnh có một bản đồ chiều sâu thô của bề mặt chiếu, cỡ khoảng 1/8 ảnh.
- **Ô bị che:** ô có chiều sâu lớn hơn bản đồ quá ngưỡng, có ghi trong research.md, thì không lấy màu từ ảnh đó.
- **Ô không ảnh nào thấy:** ô mà mọi ảnh phủ nó đều thấy bị che, hoặc đáy hố của bề mặt chiếu không ảnh nào thấy, lấy màu từ ảnh có điểm cao nhất (FR-1185) trong các ảnh phủ nó, bỏ qua che khuất, như Agisoft. Nhờ vậy rừng không còn lỗ trống.
- **Ô ngoài mọi khung ảnh** vẫn để trống.
- Chủ dự án duyệt cách này ngày 19/12/2026. Trước đó ô không ảnh nào thấy để trống.

FR-1185: Ghép theo vùng, hoà trộn ở đường nối.
- **Điểm của mỗi ảnh tại một ô:** ưu tiên nhìn thẳng (góc tia so với phương đứng nhỏ), gần tâm ảnh, và không bị che.
- **Chọn ảnh theo khối:**
  - Chọn ảnh theo khối ô (khoảng 30 cm), rồi làm mượt nhãn.
  - Một khối giữ ảnh của khối bên cạnh khi điểm chênh nhỏ. Nhờ vậy vùng của mỗi ảnh lớn và liền mạch.
- **Màu:**
  - Trong mỗi vùng, màu lấy từ đúng một ảnh, nên giữ được độ nét.
  - Trong dải chuyển khoảng một khối quanh đường nối, hai ảnh được trộn với trọng số tổng bằng 1.
- **Bù sáng theo từng ảnh:** chỉ thêm khi SC-1184 chưa đạt nếu không có nó. Mỗi ảnh có một hệ số RGB tính từ vùng chồng phủ.
- **Kết quả xác định:** cùng đầu vào cho ra cùng ortho.tif từng byte, kể cả khi chạy tiếp từ ô đã lưu.

FR-1186: Bộ đo chất lượng bình đồ, không phụ thuộc mã ứng dụng.
- **Lệnh** `tools/flycam/ortho_quality.py <ortho GeoTIFF> <thư mục ảnh> --out <json>` nhận bất kỳ bình đồ GeoTIFF RGB(A) nào: của main, của nhánh, hay của Agisoft.
- **Cách so:**
  1. Chọn N ảnh gần thẳng đứng, trải đều trên vùng.
  2. Khớp đặc trưng OpenCV giữa ảnh (thu về cùng cỡ ô) và vùng tương ứng trên bình đồ.
  3. So theo từng cửa sổ, sau một phép biến đổi cục bộ.
- **Chỉ số:**
  - Độ nét tương đối: năng lượng Laplace của bình đồ chia cho của ảnh.
  - Diện tích mảng sai màu trên cửa sổ phẳng.
  - Bậc sáng qua đường nối.
- **Ngưỡng và cách chọn cửa sổ** ghi trong research.md và giữ cố định giữa các lần đo.
- **e2e** `e2e/flycam.ortho.mjs`:
  - Chạy chuỗi xử lý trên bộ helenenschacht trong Chromium (WASM) ở hai cấu hình.
  - Lưu kết quả Căn ảnh và DEM để các lần đo sau chỉ chạy lại Tạo Ortho.
  - Xuất ortho.tif, rồi gọi bộ đo.

## Tiêu chí nghiệm thu
Đo trên i7 với bộ helenenschacht (176 ảnh, 5472×3648), Chromium headless, thiết lập mặc định. So với main 85178bb ở cùng cấu hình, chạy liền nhau.

SC-1181: Độ phân giải.
- **Cấu hình 8 luồng, 8192 MiB:** Nguồn Ortho 5.472 px, ô Ortho ≤ 1,5 cm/px.
- **Cấu hình Tiết kiệm (2 luồng, 2048 MiB):**
  - Nguồn Ortho 5.472 px, ô Ortho ≤ 2,5 cm/px.
  - Không lỗi bộ nhớ. RSS đỉnh của tiến trình trang ≤ 2,5 GiB.
- **Số của main** ở cả hai cấu hình được đo lại và ghi kèm. Lượt phản hồi là 6,6 cm/px ở cấu hình Tiết kiệm.

SC-1182: Độ nét. Đo bằng ortho_quality METHOD 4 trên ≥ 12 cửa sổ: trung vị độ nét tương đối trên các cửa sổ chung với main 6c5a747 không thấp hơn của main quá 10%, ở cả hai cấu hình (Tiết kiệm và 8 luồng).
- Chủ dự án duyệt ngày 19/12/2026, thay cho hai vế cũ "≥ 0,8 ở 8 luồng" và "≥ 2 lần main ở Tiết kiệm".

SC-1183: Mảng sai màu.
- **Cửa sổ phẳng:** tổng diện tích mảng sai màu giảm ≥ 80% so với main ở cùng cấu hình.
- **Đoạn đường có xe trong ảnh phản hồi:** không còn mảng cỏ trên mặt đường. Ảnh cắt trước và sau ghi trong research.md.

SC-1184: Đường nối. Bậc sáng trung vị qua đường nối, sau khi trộn:
- **Tiết kiệm:** ≤ 3 mức trên thang 0–255.
- **8 luồng:** chủ dự án nhận mức đo sau T032, 3,29 mức, cho đợt phát hành này (duyệt ngày 19/12/2026).
- Làm mượt đường nối thêm (bù sáng theo từng ảnh, dải trộn rộng hơn) để một spec sau.

SC-1185: Thời gian bước Ortho với 176 ảnh trên i7.
- Cấu hình 8 luồng: ≤ 6 phút.
- Cấu hình Tiết kiệm: ≤ 15 phút.
- Mỗi số là trung vị 3 lần, kèm tải 1 phút.

SC-1186: Chạy tiếp và tương thích.
- **Dừng giữa bước Ortho rồi Chạy tiếp:** ortho.tif giống từng byte với lượt chạy liền.
- **Bản tự lưu SPEC 117 có ô Ortho cũ:** tính lại Ortho, DEM dùng lại.
- **Kết quả và dự án cũ** mở được. ortho.tif không nén cũ vẫn xem và đo được.
- **Các e2e Flycam hiện có đạt:** local, workbench, viewer, wasm (gồm chạy tiếp và S3), quick.

SC-1187: So với Agisoft, chỉ khi có tệp, không chặn việc gộp.
- Người dùng xuất bình đồ Agisoft của cùng bộ ảnh. ortho_quality đo cả hai bình đồ.
- Độ nét tương đối và diện tích mảng sai màu của Flycam không kém Agisoft quá 20%.

## Giả định và điều kiện đo
- **Bộ ảnh:** helenenschacht là bộ công khai của OpenDroneMap. Nó được chép vào RAM của i7 ở `/dev/shm/helenenschacht`, để không chiếm ổ đĩa đang phục vụ hệ thống thật (ổ chỉ còn khoảng 6 GB). Máy khởi động lại thì chép lại.
- **Kết quả đo** (ortho.tif, JSON) để ở `/dev/shm` hoặc thư mục tạm, xóa sau khi ghi số. Không giữ quá 3 GB trong `/dev/shm`.
- **Máy đo:** i7 dùng chung, như SPEC 116. Dùng `nice -n 10`, mỗi lúc một việc nặng, ghi tải 1 phút với mỗi số đo.
- **Agisoft** cài trên máy của người dùng, không chạy trên i7. SC-1187 chờ người dùng gửi tệp.
