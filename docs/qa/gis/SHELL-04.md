# SHELL-04 · Thanh trạng thái bản đồ 2D

Result: PASS
Commit: 62eb19f9f38013ca30360e028ff8dd399901b493
Fixture: e2e/parity/SHELL-04.mjs, Chromium 141, MapLibre, Mốc A, tọa độ con trỏ, tâm, phạm vi, DMS, EPSG:3857 và ảnh nền mô phỏng. Tỷ lệ 1/5000, phóng 200% và 400%, tạm dừng hiển thị rồi xoay 33°.
Role: Quản trị dự án mô phỏng. Đổi chế độ hiển thị tại máy khách, không cập nhật lớp.
Reference: OpenVietGis 0c49d37605ae85cf94e8fbc891e78a1c77313043, apps/frontend/src/QgisWorkspace.tsx phần qgis-status-controls. Bản cũ ẩn canvas khi dừng. Bản này giữ khung đã vẽ trong lúc tạm dừng.
QGIS: Desktop 3.44.16-Solothurn, scripts/check-gis-desktop.py, QgsMapCanvas EPSG:3857 với mốc A. Khóa tỷ lệ rồi thay hệ số phóng, bật lại Render sau khi xoay.
Metrics: QGIS trả mẫu số 4999,999999991753 và 5000,000000016497, sai khác dưới ngưỡng 1, lệch tâm 0 m. Web giữ số hiển thị 5000, tâm hiển thị không đổi. Sau bật lại đều xoay 33° và giữ điểm đã chọn. Không tràn ngang với thanh hẹp dưới 500 CSS px.
Failures: Kiểm ảnh tải chậm, ngắt tải, chỉ báo lỗi và thu gọn khi bật AI. Áp dụng cho 2D và nguồn ảnh giả lập, chưa đánh giá tốc độ dịch vụ ảnh trực tuyến hay DPI vật lý.

Đối chiếu OpenVietGis 0c49d376, apps/frontend/src/QgisWorkspace.tsx, phần qgis-status-controls. Bản cũ dùng mức zoom gốc để đổi độ phóng đại, ẩn canvas khi bỏ Render. Framework c0df85a đã có tọa độ, tỷ lệ và xoay. Chưa có khóa, phóng đại và Render.

Áp dụng quy tắc [QGIS 3.44, thanh trạng thái](https://docs.qgis.org/3.44/en/docs/user_manual/introduction/qgis_gui.html#control-the-map-canvas) cho độ phóng đại và khóa tỷ lệ. Khi [tạm dừng vẽ](https://docs.qgis.org/3.44/en/docs/user_manual/map_views/map_view.html#suspending-rendering), giữ cảnh gần nhất đến khi bật lại. Đổi phạm vi quyền hoặc chuyển sang vẽ, đo hay sửa sẽ bỏ tạm dừng.

- packages/workbench/tests/gis-display-scale.test.mjs kiểm giới hạn 10–1000%, tâm, tỷ lệ danh nghĩa theo vĩ độ, giá trị sai và giới hạn độ phân giải. Dùng 96 CSS dpi tại tâm. Thước khoảng cách luôn theo mét thực trên pixel.
- e2e/parity/SHELL-04.mjs trên Chromium với MapLibre và dữ liệu mô phỏng kiểm con trỏ, tâm, phạm vi, DMS, EPSG:3857, tỷ lệ 1∶5000, ký hiệu điểm khi phóng đại 200%, khóa rồi zoom lên 400%, xoay khi ngừng vẽ và giữ lựa chọn khi bật lại. Mô phỏng trì hoãn và mất toàn bộ ô ảnh. Mở AI và Thuộc tính cùng lúc, đo tràn và đổi góc từ menu thu gọn.
- Cần rà nhãn, nét vẽ, mức zoom cực trị, nguồn ảnh thật. Render giữ cảnh hiện tại trong React và tạm dừng cập nhật camera, dữ liệu MapLibre. Các yêu cầu đã gửi có thể hoàn tất. Không áp dụng cho chế độ Địa cầu.

T159 · Trên QGIS Desktop 3.44, thử QgsMapCanvas ở EPSG:3857 với mốc A (108.438, 11.942). Đặt 1/5000, phóng đại 200%, khóa tỷ lệ rồi phóng thêm hai lần. Kiểm riêng mẫu số và hệ số phóng đại. Mở khóa, đặt 100%, tắt Render, xoay 33° và bật lại. Đo khoảng lệch tâm theo mét chiếu và kiểm đúng ID còn chọn. Chưa so điểm ảnh trong lúc tạm dừng hoặc DPI vật lý.

Mốc be142eca398d048683a65ca708b04f83993db7cd. Trên QGIS Desktop 3.44.16, mẫu số 4999,999999991753 ở 200% và 5000,000000016497 ở 400% đều nằm trong ngưỡng 1. Khi bật lại Render, góc 33°, tâm lệch 0 m, còn chọn đúng 1 đối tượng. Chromium dùng tỷ lệ hiển thị 5000 ở cả hai mức, cùng góc và tọa độ hiển thị. Đã kiểm mã giao diện quản trị với API giả và dữ liệu bộ nhớ trên desktop. Không suy ra độ chính xác trắc địa.
