# STYLE-02 · Ký hiệu lớp và chú giải

Result: DEV

Tái hiện tại 3f8a02e. Trên lớp điểm, Thuộc tính lớp → Ký hiệu chỉ có màu đơn, độ đậm và bán kính. Đã đối chiếu symbology/graduated.ts tại 0c49d376. Phần này thêm phân loại theo giá trị, khoảng đều và phân vị. Chưa có Jenks, độ lệch chuẩn hay mốc tròn.

Dữ liệu kiểm thử Chromium gồm 5 điểm, cặp giá trị (0, A), (10, B), (10.01, A), (20, null), (null, null). Quyền quản trị viên giả lập, sửa trình bày, lưu, tải lại. Đếm nhóm A, B, NULL lần lượt 2, 1, 2. Hai khoảng [0, 10] và (10, 20] có 2, 2 điểm và một giá trị khác. e2e/parity/STYLE-02.mjs đếm pixel của ba màu trong MapLibre ở bán kính 5 px trước và sau F5. Thu gọn chú giải giữ nguyên lớp. Đổi về ký hiệu đơn rồi lưu và tải lại, không còn chú giải con.

Đối chiếu PyQGIS 3.44.16-Solothurn, linux amd64, ảnh qgis/qgis@sha256:2412d253c5abba2b1ad53050c0d4a4aeaae0f7abc27cb3714d300204e3bf3232, chạy ngoại tuyến trên i7. QgsGraduatedSymbolRenderer hai QgsRendererRange 0–10, 10–20 trả #123456 cho 0 và 10, #abcdef cho 10.01 và 20. QgsCategorizedSymbolRenderer với A, B, None cho nhóm màu tương ứng #123456, #abcdef, #999999. Khác biệt khi chia khoảng trên trường NULL, QGIS không vẽ nếu thiếu quy tắc cho NULL. Web dùng màu dự phòng có thể sửa và đếm vào Giá trị khác. Chưa nghiệm thu tương đương toàn bộ.

Trên bộ thử biệt lập Rust/PostGIS 277af6fb, lưu màu #123456 theo trường name của Điểm mốc, nạp lại dự án, kiểm tra kiểu và màu chú giải Trạm đo. Chưa thử nhiều phiên tranh chấp kiểu, dữ liệu đa trang hoặc hình in. Tối đa 32 giá trị phân loại hoặc 9 khoảng. Số lượng tính trên đối tượng đã tải. Cần phân loại lại nếu muốn tạo thêm mục cho giá trị mới. Màu, khóa nhóm và ngưỡng lưu trong display của bản đồ. Không chuyển thuộc tính vào worker.
