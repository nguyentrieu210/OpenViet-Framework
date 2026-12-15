# STYLE-01 · Hộp thoại Thuộc tính lớp

Result: DEV

Chromium trên dữ liệu mô phỏng. Nhấn một lần chọn lớp, Alt+Enter và nhấp đúp mở cùng hộp thoại bảy mục. Kiểm đủ tiêu đề từng mục. Áp dụng màu #112233, chỉnh sang #334455 rồi hủy, kiểm tra màu còn #112233 trên cây và khi mở lại. OK nhận #554433. Không mở thêm dock Thuộc tính đối tượng.

Hai ca bổ sung đối chiếu tên trùng, tên riêng, trả focus sau Esc, quyền sửa kiểu của dự án khi lớp chỉ đọc và chế độ xem trước khi dự án chỉ đọc. Chạy scripts/check-gis-desktop.py trong QGIS Desktop 3.44 với cấu hình tạm và OVF_DISPOSABLE_QGIS=1. Không chạy trong phiên QGIS của người dùng vì tiến trình tự kết thúc.

Cần kiểm các tổ hợp quyền với toàn bộ trường cấu hình.

Trong QGIS Desktop 3.44.16, bấm đơn chọn đúng ID và nhấp đúp tên mở QgsVectorLayerProperties ở mục Symbology trong cấu hình tạm. Kiểm trực tiếp các nút Apply, OK và Cancel đang hiện, đóng bằng Cancel. Hai lần gửi Alt+Enter qua QtTest không quan sát thấy dialog, phím tắt mActionLayerProperties trong cấu hình thử trống. Framework có thêm phím Alt+Enter và tiêu đề phân biệt lớp cùng tên. Không suy ra tất cả phím, nội dung bảy mục và thao tác áp dụng giống QGIS.
