# EDIT-07 · Số hóa

Result: PASS
Commit: 62eb19f9f38013ca30360e028ff8dd399901b493
Fixture: e2e/parity/EDIT-07.mjs, Chromium 141 trên i7, đường đo, vùng vẽ và tọa độ EPSG:3857. Mốc (100, 200), con trỏ (107, 210). So trường hợp góc −45° với độ dài 100 m, bốn phép tính COGO và khóa trên hai trục độc lập.
Role: Người chỉ đọc và người được sửa, dịch vụ trình duyệt giả lập. Đối chiếu riêng API Rust 277af6fb với PostGIS ở vùng dev, danh tính mô phỏng. Không ghi đối tượng khi đo hoặc tính.
Reference: OpenVietGis 0c49d37605ae85cf94e8fbc891e78a1c77313043, digitizing.ts b850577dfce2dfd42bd6ec3014ecc66bdb74c3a7, CadTool.tsx. Đối chiếu trực tiếp hàm ORTHO cũ với hàm mới, 10 vĩ độ từ −84 đến 84°, 10.000 hướng mỗi vĩ độ.
QGIS: Desktop 3.44.16-Solothurn, scripts/check-gis-cad-desktop.py lớp đường bộ nhớ, kiểm khóa một lần và 7 tổ hợp Ctrl và Shift. scripts/check-gis-cad.py dùng QgsCadUtils, QgsPointXY, QgsGeometryUtils, QgsGeometry.
Metrics: 100.000 cặp ORTHO khớp tuyệt đối, 32.028 ngang và 67.972 dọc. 13 phép dựng sai số dưới 10⁻⁷ m chiếu, 5 kết quả COGO đúng. Hai vai trò giữ độ lệch lặp lại trong 0,05 px. Kiểm song song, vuông góc, bấm đặt, đường dựng, hoàn tác và làm lại.
Failures: Không có đỉnh gốc, tọa độ sai miền, số không hữu hạn, phím lặp, IME, Space, gõ trong biểu mẫu, quyền bị rút, lỗi xác thực và kết quả tính về muộn. Ctrl+Y ưu tiên làm lại. Đối chiếu chỉ áp dụng cho FR-042, không chứng nhận trắc địa.

Thử nhập độ lệch âm theo mét chiếu, dấu phẩy, vượt giới hạn, chuyển về X/Y, hoàn tác, làm lại và bật tắt đường dựng. Đường dựng là hướng kéo dài trên màn hình khi di chuột. Không tạo lớp hay thêm đối tượng. Các ca khóa, song song và vuông góc dùng chung bộ gis-constraints và spatial-tools.local. Các so sánh API PyQGIS bên dưới tách biệt với kiểm tra chuột và phím trực tiếp trong ứng dụng QGIS.

Nguồn 0c49d376, CoreMapTools.tsx, ProfessionalTools.tsx, digitizing.ts và cad/CadTool.tsx. T178 đối chiếu trục ORTHO, điểm xem trước và điểm đặt, ưu tiên bắt dính, kéo và nhập ΔXY, kiểm khi xoay 15°. T179 đối chiếu cửa sổ COGO của bản cũ với bốn phép tính phẳng trong cad_bridge.rs 277af6fb. Phân biệt điểm giao ngoài đoạn và không có điểm bắt. Chỉ phép tính điểm cuối có giao diện trong CadTool cũ.

T180 dùng bản vá scripts/gis-session-cogo.patch trên mã nguồn dịch vụ 153553e5. Kiểm bốn POST riêng theo dự án, CSRF, quyền và xử lý kết quả muộn. Ca trình duyệt dùng hai vai trò mô phỏng. Tọa độ mặt phẳng theo đơn vị nhập, không chuyển đổi hệ tọa độ hay chứng nhận độ chính xác trắc địa.

Trên vùng thử i7, 14 ca Rust ở dịch vụ phiên đạt. Chạy phiên thử với Framework mô phỏng, API Rust 277af6fb và PostGIS riêng. Mười kết quả bao gồm phương vị 450°, hai giao điểm, song song, dịch hai phía, ba cách bắt và không bắt. Kiểm từ chối sai phương thức, CSRF, query, phép tính ngoài danh sách và đoạn suy biến. Sau tính toán dự án thử vẫn không có lớp.

T181 dùng scripts/check-gis-cad.py và cùng tọa độ kiểm trong EDIT-07. EPSG:3857 dùng mét chiếu, góc từ trục Đông ngược chiều kim đồng hồ hoặc từ cạnh trước, phân biệt với phương vị cầu. QGIS offsetCurve dùng dương trái, API dịch dùng dương phải. Phép so sánh đổi dấu và so hai điểm đầu cuối không phụ thuộc thứ tự GEOS. Ca so khớp số học không chứng nhận mọi thao tác trên giao diện desktop.

Với PyQGIS 3.44.16, đối chiếu 9 điểm dựng ở EPSG:3857 với dung sai nội bộ 10⁻⁷ m chiếu trên mẫu nhỏ, và 5 kết quả từ Rust với QgsPointXY.project, segmentIntersection, offsetCurve. Ca Chromium đối chiếu nét ngang qua độ dài SVG, kiểu nét và tọa độ đỉnh đã chốt đến 0,05 px. Kiểm thao tác trong ba giao diện sáng, tối, hồng phấn và khi thu hồi dự án đang mở. Chưa xác nhận trên dữ liệu khảo sát thật.

Trên QGIS Desktop 3.44.16, Xvfb 1440 × 900, lệnh D mở độ dài, A mở góc có dấu, X vào tọa độ X. scripts/check-gis-cad-desktop.py dùng lớp đường bộ nhớ rỗng, đoạn 100 m chiếu và −45°. Khóa một lần nhả sau khi bấm. COGO đã thu gọn theo nội dung sau khi đo khung 636 px cho nội dung 322 px tại 1180 × 740, nhận theme trực tiếp từ Workbench.

### T184 · Khóa tại con trỏ

QGIS Desktop 3.44.16, lớp bộ nhớ EPSG:3857. Trong QTest, sau khi dựng đoạn 100 m theo góc −45°, Ctrl+X, Ctrl+Y, Ctrl+D, Ctrl+A đổi riêng trạng thái khóa X, Y, khoảng cách, góc. Rê con trỏ không đổi số đã khóa. Shift+X, Shift+Y, Shift+A thay đổi chế độ tương đối của từng trường. scripts/check-gis-cad-desktop.py đối chiếu nút đang bật và giá trị sau khi di chuyển. scripts/check-gis-cad.py bổ sung hai trục độc lập và hai trường hợp trộn tọa độ tuyệt đối với tương đối.

Trong trình duyệt, Ctrl+Y ưu tiên làm lại khi có lịch sử vừa hoàn tác. Phím luôn làm lại là Ctrl+Shift+Z. Độ lệch Δ theo mét EPSG:3857, X/Y tuyệt đối theo độ WGS 84. Phép so sánh với QGIS dùng cùng đơn vị sau khi chiếu. Không áp dụng phím của bản đồ trong ô nhập. Chỉ ghi sau khi người dùng chốt hình và xác nhận lưu.
