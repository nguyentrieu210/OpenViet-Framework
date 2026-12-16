# SHELL-06 · Tập trung bản đồ và toàn màn hình

Result: DEV

Nguồn OpenVietGis 0c49d376, apps/frontend/src/LiveApp.tsx, packages/ui-react/src/workbench/chrome-preferences.ts và manifest T014. Trên Framework 2bd0d82 khi nhấn F7, khung bị co về 0 × 0 vẫn giữ focus trên nút tách lớp. Chưa có lệnh toàn màn hình riêng.

Ca e2e/parity/SHELL-06.mjs kiểm F7 chuyển focus vào bản đồ, thanh vẫn hiện, khôi phục focus về khung lớp. Bắt đầu vẽ một điểm, F8, Shift+F11, thoát toàn màn hình và F8 lần nữa. Kiểm số đỉnh chưa lưu, chiều rộng, focus và trạng thái thanh ở từng bước. F7 và F8 giữ theo SPEC 029. Phím toàn màn hình GIS là Shift+F11 để F11 mặc định cho trình duyệt.

Dữ liệu giả trên Chromium desktop. Chưa đối chiếu trực tiếp QGIS 3.44, trình duyệt khác hoặc cửa sổ PWA trên Windows.

T161 · Ở mốc 6c8e387, useGisLayout tìm canvas 2D kể cả khi controls.css ẩn nó. Mở Địa cầu, về Việt Nam, nhấn F7 từ bảng lớp, phím phải đưa kinh độ từ 107° lên 112°. Dùng Space hai lần để xoay rồi dừng, đổi 2D và quay lại, nhấn F8 hai lần. So focus với bề mặt đang thấy, nút lớp và kinh độ. Kiểm riêng hai trường hợp trì hoãn tải mã Địa cầu trong Chromium, giữ focus ở lựa chọn mới của người dùng nếu đã chuyển.
