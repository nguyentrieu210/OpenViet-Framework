# SPEC 117: Flycam giữ ảnh tại chỗ và chạy nhanh một chạm

- Phản hồi của người dùng ngày 18/12/2026, sau khi SPEC 115 và 116 lên openvietgis.cloud:
  - bản web chép lại ảnh trên máy;
  - thiếu nút thao tác nhanh như Agisoft, ví dụ căn ảnh chạy tự động.
- Nguyên nhân đã đối chiếu trong mã main 8763f3b (chi tiết ở research.md):
  - **Tự lưu chép ảnh.** Ô Tự lưu của bản web bật sẵn. Khi chạy, `begin()` trong recovery.ts ghi cả đối tượng File của mọi ảnh vào IndexedDB, nên trình duyệt chép toàn bộ byte ảnh vào hồ sơ trình duyệt.
  - **Lưu dự án chép ảnh.** Lệnh Lưu dự án trên web (`saveProject` trong project.ts) ghi từng ảnh thành `<id>.ovfly/images/<i>.jpg`.
  - **Bản Windows không chép.** Bản Windows, kể cả gói ngày 16/12, chỉ lưu đường dẫn tới ảnh gốc và ảnh thu nhỏ 128 px (dự án phiên bản 2).
  - **Thiếu nút chạy nhanh.**
    - Nút Chạy tự động chỉ nằm trong hộp thoại Căn ảnh, và chỉ hiện khi Thiết lập chọn chạy đầy đủ.
    - Các nút Quy trình trên thanh công cụ chỉ mở hộp thoại.
    - Dừng và Chạy tiếp chỉ có trong trình đơn.
- Mục tiêu:
  - Ảnh gốc ở nguyên chỗ cũ. Flycam chỉ giữ tham chiếu tới ảnh và phần tiến độ, và chỉ chép ảnh khi người dùng chọn.
  - Chạy được bằng một chạm từ thanh công cụ.
- Ràng buộc:
  - **Kết quả xử lý không đổi.** Cùng ảnh, cùng thiết lập thì report.json và sản phẩm như trước.
  - **Bố cục SPEC 115 giữ nguyên,** chỉ thêm nút vào nhóm Quy trình của thanh công cụ, thêm mục vào trình đơn và thêm một lựa chọn trong Thiết lập. Chủ dự án, người giữ SPEC 115, đồng ý ngày 18/12/2026.
  - **Không thêm thư viện.**
    - Chromium có sẵn File System Access API: `showOpenFilePicker`, `showDirectoryPicker`, `DataTransferItem.getAsFileSystemHandle`, `FileSystemHandle` lưu trong IndexedDB, `queryPermission` và `requestPermission`.
    - Trình duyệt không có API này (Firefox, Safari) dùng ô chọn tệp như hiện nay.
  - **Bản Windows giữ cách liên kết ảnh hiện tại.** Gói Windows mới phải dựng lại riêng, ngoài spec này.

## Câu chuyện người dùng

### US1 – Tự lưu không chép ảnh (P1)
1. Kỹ sư chọn thư mục 500 ảnh trên Chrome rồi bấm Chạy tự động. Ổ đĩa không bị chiếm thêm một khoảng bằng cỡ bộ ảnh.
2. Lỡ đóng tab, kỹ sư mở lại trang và bấm Chạy tiếp.
3. Trình duyệt hỏi một lần xin đọc thư mục ảnh, rồi chạy tiếp từ mốc đã lưu.

### US2 – Lưu dự án không chép ảnh (P1)
1. Kỹ sư bấm Lưu dự án. Thư mục .ovfly chỉ có project.json và ảnh thu nhỏ, ảnh gốc vẫn ở thư mục cũ.
2. Mở lại trên cùng trình duyệt chỉ cần cho phép đọc. Trên máy khác thì chọn thư mục ảnh.
3. Muốn mang cả ảnh sang máy khác thì tích Chép ảnh vào dự án.

### US3 – Nút chạy nhanh (P1)
1. Thêm ảnh xong, kỹ sư bấm một lần Căn ảnh hoặc Chạy tự động trên thanh công cụ. Xử lý chạy ngay với thiết lập hiện tại, không qua hộp thoại.
2. Dừng và Chạy tiếp nằm trên thanh công cụ.
3. Hộp thoại thiết lập vẫn mở được từ trình đơn cho ai cần chỉnh.

### US4 – Tự chạy sau khi thêm ảnh (P2)
Người dùng có thể chọn trong Thiết lập: thêm ảnh xong thì tự Căn ảnh, hoặc tự Chạy tự động. Mặc định không tự chạy.

### Trường hợp biên
Mỗi trường hợp dưới đây phải báo rõ ảnh nào và cách xử lý, không được chạy trên ảnh sai:
- Ảnh bị đổi tên, xóa, sửa hoặc thay sau khi lưu, hoặc đổi trong lúc đang chạy.
- Người dùng từ chối quyền đọc.
- Thư mục ảnh nằm trên ổ rời đã rút.
- Ảnh kéo thả từ nhiều thư mục.
- Trình duyệt không có File System Access API.
- Quyền trở về `prompt` sau khi khởi động lại trình duyệt.
- Tab khác đang chạy cùng dự án.
- Dự án cũ: phiên bản 1 (có images/) và phiên bản 2 (Windows).
- Bản tự lưu cũ đã chứa byte ảnh.
- Hết dung lượng.
- Bấm nút nhanh khi thiếu ảnh hoặc thiếu GPS.

## Yêu cầu

FR-1171: Ảnh nhập trên web giữ tham chiếu tệp khi trình duyệt cho phép.
- **Cách lấy tham chiếu:**
  - Chọn ảnh dùng `showOpenFilePicker`, chọn nhiều tệp JPEG.
  - Chọn thư mục dùng `showDirectoryPicker` ở chế độ đọc, rồi duyệt đệ quy như ô chọn thư mục hiện nay.
  - Kéo thả gọi `getAsFileSystemHandle` ngay trong sự kiện drop. Thư mục thả vào được duyệt như Chọn thư mục.
- **Dữ liệu giữ cho mỗi ảnh:** tham chiếu gốc (thư mục đã chọn, hoặc tệp khi chọn lẻ), đường dẫn tương đối trong thư mục đó, cỡ và thời điểm sửa.
- **Hộp chọn:** hủy hộp chọn không báo lỗi.
- **Dự phòng:** không có API thì dùng ô chọn hiện tại, ảnh không có tham chiếu.
- **Giữ như SPEC 116:** thứ tự, phát hiện ảnh trùng, ảnh thu nhỏ, và kiểm tra ảnh trong worker (FR-1169).

SC-1171: Kiểm trên Chromium ở i7, với bộ 176 ảnh 4000×3000 như SC-1169, nạp qua thư mục.
- **Thay hộp chọn trong e2e:** e2e thay hộp chọn bằng một thư mục OPFS, vì không bấm được hộp thoại hệ thống.
- **Tự lưu bật, Căn ảnh ở chế độ nhanh:**
  - Phần `input` của bản tự lưu ≤ 16 KiB × số ảnh + 64 KiB, và không chứa Blob ảnh gốc nào. Gốc trên main là bằng tổng byte ảnh.
  - Mức tăng `navigator.storage.estimate().usage` trong lần chạy không vượt tổng các phần tiến độ cộng 2 MiB.
- **Tải lại trang rồi bấm Chạy tiếp:**
  - Quyền đang `granted` thì không phải chọn lại ảnh, và chạy tiếp từ mốc đã lưu.
  - Quyền `prompt` thì một cú bấm Cho phép là chạy. Phần này kiểm bằng kiểm thử đơn vị với tham chiếu giả.
  - Quyền `denied` thì hiện Chọn lại thư mục ảnh.
- **Ảnh bị đổi hoặc mất:**
  - Sửa một ảnh (cùng cỡ, khác nội dung) hoặc xóa một ảnh thì Chạy tiếp dừng trước khi xử lý, và nêu đúng tên ảnh.
  - Chọn lại đúng thư mục thì chạy tiếp được.
  - Thư mục có ảnh khác SHA-256 bị từ chối.
- **Trình duyệt không có API** (e2e xóa ba hàm API): bản tự lưu không chứa Blob ảnh, và Chạy tiếp yêu cầu chọn lại ảnh. Khi bật Chép ảnh vào trình duyệt thì chạy như trên main.
- **Tương thích bản cũ:** bản tự lưu cũ chứa byte ảnh (tạo bằng main) vẫn Chạy tiếp được.
- **Kết quả không đổi:** báo cáo căn ảnh với ảnh liên kết trùng với khi nạp qua ô chọn tệp. Cùng report.json, trừ id và thời gian.

FR-1172: Tự lưu trên web không ghi byte ảnh gốc khi ảnh có tham chiếu.
- **Phần `input` chứa:** params, snapshot, cờ báo ảnh là liên kết, và với mỗi ảnh:
  - tham chiếu, đường dẫn tương đối, tên, cỡ, thời điểm sửa và SHA-256;
  - thông tin EXIF đã đọc, vị trí và ảnh thu nhỏ.
- **Ảnh không có tham chiếu:**
  - Byte ảnh chỉ được chép khi người dùng bật ô Chép ảnh vào trình duyệt, mặc định tắt.
  - Khi ô tắt, Tự lưu vẫn lưu tiến độ, và Chạy tiếp yêu cầu chọn lại ảnh.
- **Dòng gợi ý dưới nút chạy** nói đúng việc sẽ làm, ví dụ "Tự lưu tiến độ, ảnh gốc giữ nguyên chỗ cũ" hoặc "và chép X ảnh vào trình duyệt".
- **Danh sách "Dự án trên máy này":**
  - hiện dung lượng thật đã lưu;
  - ghi "Ảnh liên kết" hoặc "Có chép ảnh" cho từng bản.

FR-1173: Chạy tiếp và mở kết quả tự lưu khi ảnh là liên kết.
- **Xin quyền:**
  - `queryPermission({mode: 'read'})` cho từng tham chiếu gốc. Kết quả `granted` thì đọc luôn.
  - Kết quả `prompt` thì hiện nút Cho phép đọc ảnh gốc. Nút gọi `requestPermission` trong chính cú bấm.
  - Mỗi thư mục gốc chỉ hỏi một lần.
- **Kiểm tra từng ảnh đọc lại:**
  - Cỡ khác thì ảnh đã đổi.
  - Chỉ thời điểm sửa khác thì băm lại SHA-256 trong worker. Khớp thì dùng, khác thì dừng và nêu tên ảnh.
- **Ảnh mất, bị từ chối quyền hoặc khác ảnh:** đưa lựa chọn Chọn lại thư mục ảnh.
  - Khớp theo đường dẫn tương đối, rồi theo tên.
  - Bắt buộc cùng SHA-256.
  - Ảnh không khớp được thì liệt kê ra và không chạy.
- **Ảnh đổi trong lúc chạy** (lỗi đọc tệp): dừng, nêu tên ảnh, giữ tiến độ để chạy tiếp.
- **Bản tự lưu cũ** đã chứa byte ảnh vẫn mở và chạy tiếp như trước.

FR-1174: Lưu dự án trên web mặc định không chép ảnh.
- **Nội dung thư mục `<id>.ovfly`:** project.json phiên bản 3 và `thumbs/<i>.jpg` (ảnh thu nhỏ 128 px). Không có images/.
- **project.json phiên bản 3 ghi cho mỗi ảnh:**
  - sha256, tên, đường dẫn tương đối và vị trí, như phiên bản 1;
  - cỡ;
  - camera, thời điểm chụp và lỗi, như phiên bản 2.
- **Tham chiếu thư mục ảnh** lưu trong IndexedDB theo id dự án. Không ghi đường dẫn tuyệt đối ra tệp.
- **Mở dự án phiên bản 3:**
  1. Người dùng chọn thư mục .ovfly.
  2. Trình duyệt còn tham chiếu thì xin quyền đọc như FR-1173. Không còn thì yêu cầu chọn thư mục ảnh.
  3. Khớp ảnh và kiểm tra SHA-256 như FR-1173. Kiểm tra ảnh chạy trong worker như FR-1169.
- **Ghi phiên bản 1 như hiện nay** khi tích ô Chép ảnh vào dự án trong lúc lưu, hoặc khi ảnh không có tham chiếu.
- **Dự án cũ:** phiên bản 1 và 2 mở như trước.
- **Bản Windows gặp phiên bản 3:** báo "Dự án lưu trên web: mở bằng Chrome hoặc Edge, hoặc lưu lại trên web kèm Chép ảnh vào dự án."

SC-1172: Lưu dự án 176 ảnh trên Chromium ở i7.
- **Kích thước và thời gian lưu:**
  - .ovfly không có images/, tổng ≤ 5 MiB.
  - Thời gian lưu ≤ 2 s, kèm số gốc đo trên main.
- **Mở lại:**
  - Cùng hồ sơ trình duyệt thì không phải chọn ảnh.
  - Hồ sơ mới thì chọn thư mục ảnh là mở được. Thứ tự, ảnh trùng và SHA-256 giống dự án phiên bản 1 của cùng bộ ảnh.
  - Một ảnh bị đổi thì báo đúng ảnh đó.
- **Tương thích:**
  - Dự án phiên bản 1 và 2 trong kiểm thử vẫn mở.
  - Chép ảnh vào dự án tạo phiên bản 1 giống main: cùng project.json trừ id, cùng các tệp images/.

FR-1175: Nhóm Quy trình trên thanh công cụ có các nút chạy ngay.
- **Các nút:**
  - Căn ảnh: chạy căn ảnh.
  - Chạy tự động: chạy cả chuỗi.
  - Chạy tiếp: chỉ hiện khi có bản dở.
  - Dừng xử lý.
- **Khi bấm:** chạy ngay với thiết lập hiện tại, không mở hộp thoại.
- **Chạy tự động làm đúng như nút Chạy tự động trong hộp thoại hiện nay:**
  - trên web: Căn ảnh, Điểm dày, DEM, Ortho;
  - trên Windows: theo Sản phẩm đã chọn.
- **Các mục có dấu "…" giữ nguyên:**
  - Căn ảnh…, Dựng điểm dày…, Tạo DEM…, Tạo Ortho… vẫn mở hộp thoại thiết lập như trước.
  - Chúng vẫn ở trình đơn Quy trình.
  - Thanh công cụ giữ Dựng điểm dày…, Tạo DEM…, Tạo Ortho… và Xuất…
- **Nút không dùng được:** hiện mờ, và chú thích nói lý do: chưa có ảnh, thiếu ảnh, cần GPS hoặc mốc đo, đang xử lý, hoặc Thiết lập đang chọn Chỉ căn ảnh (riêng nút Chạy tự động).
- **Các lối vào khác:** các lệnh mới có trong trình đơn Quy trình, trong Ctrl+K, và trong trình đơn của mục Căn ảnh ở cây Không gian làm việc.

SC-1173: Kiểm trên Chromium ở i7 với bộ ảnh GPS của e2e.
- **Căn ảnh:** có ảnh hợp lệ thì một cú bấm Căn ảnh trên thanh công cụ bắt đầu xử lý trong ≤ 300 ms (nhãn tiến độ hiện ra). Không hộp thoại nào mở.
- **Chạy tự động:** một cú bấm chạy tới Ortho. Kết quả cùng tập sản phẩm và report.json cùng cấu trúc với nút Chạy tự động trong hộp thoại.
- **Dừng:** nút Dừng trên thanh công cụ dừng trong ≤ 2 s và báo "Đã dừng. Có thể chạy lại.".
- **Chạy tiếp:** nút hiện trên thanh công cụ khi có bản dở.
- **Nút mờ:** chú thích đúng lý do ở năm trạng thái: không ảnh, thiếu ảnh, cần GPS, đang chạy, Chỉ căn ảnh.
- **Bàn phím:** Ctrl+K tìm thấy Chạy tự động. Các nút nhận Tab và Enter.
- **Bố cục SPEC 115:** e2e flycam.workbench vẫn đạt.

FR-1176: Thiết lập có mục "Sau khi thêm ảnh".
- **Lựa chọn:** Không làm gì, Căn ảnh, Chạy tự động. Mặc định Không làm gì.
- **Nơi lưu:** trường tùy chọn `after` của profile, lưu cả trong project.json. Dự án cũ không có trường này vẫn mở.
- **Khi bật:**
  - Thêm ảnh xong (kiểm tra ảnh hoàn tất) thì chạy đúng một lần với thiết lập hiện tại.
  - Bị chặn thì không chạy, và ghi lý do vào Nhật ký.
  - Lần thêm ảnh bị hủy hoặc lỗi thì không chạy.

SC-1174:
- **Kiểm thử đơn vị:** mặc định không tự chạy. Giá trị lưu rồi mở lại vẫn giữ. Dự án cũ không có trường vẫn mở.
- **Chromium:**
  - Chọn Căn ảnh, thêm bộ ảnh e2e thì căn ảnh chạy đúng một lần.
  - Ở chế độ GPS mà ảnh thiếu GPS thì không chạy, và Nhật ký nêu lý do.

## Giả định và điều kiện đo
- **Trình duyệt:**
  - Chromium 122 trở lên (Chrome, Edge) có File System Access API và giữ được quyền giữa các lần mở.
  - Flycam chạy cùng nguồn gốc với trang. API này bị chặn trong iframe khác nguồn gốc.
- **Cách kiểm:**
  - e2e trên i7 dùng Chromium headless và thay hộp chọn bằng thư mục OPFS.
  - Đường xin quyền `prompt` và `denied` kiểm bằng kiểm thử đơn vị với tham chiếu giả.
- **Máy đo:** i7 dùng chung, như SPEC 116.
  - Mỗi số đo là trung vị của 3 lần, ghi kèm tải 1 phút của từng lần.
  - Mỗi bộ dữ liệu ≤ 600 MB và xóa sau khi đo.
- **Tương thích:** các trường mới trong project.json và bản tự lưu là tùy chọn. Trình đọc cũ bỏ qua chúng.
