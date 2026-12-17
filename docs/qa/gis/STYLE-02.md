# STYLE-02 · Ký hiệu lớp và chú giải

Result: DEV

Tái hiện tại 3f8a02e. Trên lớp điểm, Thuộc tính lớp → Ký hiệu chỉ có màu đơn, độ đậm và bán kính. Đã đối chiếu symbology/graduated.ts tại 0c49d376. Phần này thêm phân loại theo giá trị, khoảng đều và phân vị. Ngắt tự nhiên (Jenks), độ lệch chuẩn và số tròn được bổ sung ở mục cuối.

Dữ liệu kiểm thử Chromium gồm 5 điểm, cặp giá trị (0, A), (10, B), (10.01, A), (20, null), (null, null). Quyền quản trị viên giả lập, sửa trình bày, lưu, tải lại. Đếm nhóm A, B, NULL lần lượt 2, 1, 2. Hai khoảng [0, 10] và (10, 20] có 2, 2 điểm và một giá trị khác. e2e/parity/STYLE-02.mjs đếm pixel của ba màu trong MapLibre ở bán kính 5 px trước và sau F5. Thu gọn chú giải giữ nguyên lớp. Đổi về ký hiệu đơn rồi lưu và tải lại, không còn chú giải con.

Đối chiếu PyQGIS 3.44.16-Solothurn, linux amd64, ảnh qgis/qgis@sha256:2412d253c5abba2b1ad53050c0d4a4aeaae0f7abc27cb3714d300204e3bf3232, chạy ngoại tuyến trên i7. QgsGraduatedSymbolRenderer hai QgsRendererRange 0–10, 10–20 trả #123456 cho 0 và 10, #abcdef cho 10.01 và 20. QgsCategorizedSymbolRenderer với A, B, None cho nhóm màu tương ứng #123456, #abcdef, #999999. Khác biệt khi chia khoảng trên trường NULL, QGIS không vẽ nếu thiếu quy tắc cho NULL. Web dùng màu dự phòng có thể sửa và đếm vào Giá trị khác. Chưa nghiệm thu tương đương toàn bộ.

Trên bộ thử biệt lập Rust/PostGIS 277af6fb, lưu màu #123456 theo trường name của Điểm mốc, nạp lại dự án, kiểm tra kiểu và màu chú giải Trạm đo. Chưa thử nhiều phiên tranh chấp kiểu, dữ liệu đa trang hoặc hình in. Tối đa 32 giá trị phân loại hoặc 9 khoảng. Số lượng tính trên đối tượng đã tải. Cần phân loại lại nếu muốn tạo thêm mục cho giá trị mới. Màu, khóa nhóm và ngưỡng lưu trong display của bản đồ. Không chuyển thuộc tính vào worker.

### Jenks, độ lệch chuẩn và số tròn

Nhánh claude/029-style trên nền f54fefb chuyển computeBreaks của symbology/graduated.ts tại 0c49d376. Độ lệch chuẩn và số tròn cho đúng biên của bản cũ trên ba bộ số tổng hợp: 17 giá trị theo bốn nhóm, bốn giá trị của ca này và 1500 giá trị giả ngẫu nhiên. gis-classification.test.mjs giữ các biên đó. Bản cũ gộp mất một lớp Jenks khi lớp thấp nhất chỉ có giá trị nhỏ nhất. Bản mới giữ lớp [0 – 0] như QgsClassificationJenks.

Đối chiếu bằng PyQGIS 3.44.3-Solothurn trong conda trên i7, không nối mạng, classesV2 trên lớp bộ nhớ cùng giá trị. Jenks trùng biên với 17 giá trị ở k bằng 2, 4, 5, với bốn giá trị của ca này ([0, 0, 20] khi k=2, [0, 0, 10, 10.01, 20] khi k=4) và với 1500 giá trị ở k bằng 2, 5. Ở k=4 trên 1500 giá trị, QGIS trả 25,0, 50,3, 75,8 còn Framework trả 25,1, 50,4, 75,8. Tổng bình phương trong lớp của Framework là 80259,38, của QGIS là 80261,05. Trên 3000 giá trị, Framework lấy mẫu đều giữ hai đầu nên có thể khác QGIS. Số tròn và độ lệch chuẩn theo bản cũ, khác QGIS. QGIS dùng prettyBreaks kiểu R rồi kẹp hai đầu vào min và max. Với 17 giá trị và k=4, QGIS cho 1, 20, 40, 60, 80, 100, 102, bản cũ và Framework cho 0, 50, 100, 150. Cách chia có thể ra ít lớp hơn số đã chọn.

e2e/parity/STYLE-02.mjs chọn Jenks hai lớp trên năm điểm, đếm chú giải 1, 3, 1 và điểm ảnh của ba màu, xuất QML rồi nạp lại. QGIS 3.44.3 mở jenks.qml thành graduatedSymbol với hai khoảng 0–0 và 0–20, gán 0 vào #123456, 10, 10.01 và 20 vào #abcdef, NULL không có ký hiệu. Nhập QML hoặc SLD chấp nhận khoảng đầu có hai biên bằng nhau. QML không mang tên phương pháp nên sau khi nhập, kiểu hiện là Khoảng đều với cùng các biên.

Sau khi lưu phân loại A, B, NULL và tải lại, ca thử chuyển sang Địa cầu, về Việt Nam và ghi màu tô trên canvas địa cầu. Đủ ba màu #123456, #abcdef, #999999, rồi trở về 2D vẫn đếm đúng 2, 1, 2 điểm ảnh. Chưa đếm điểm ảnh trên địa cầu vì năm điểm cách nhau khoảng 380 m chồng lên nhau ở mức thu phóng này.
