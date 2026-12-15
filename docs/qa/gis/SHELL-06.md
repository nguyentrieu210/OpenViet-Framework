# SHELL-06 · Tập trung bản đồ và toàn màn hình

Result: DEV

Nguồn OpenVietGis 0c49d376, apps/frontend/src/LiveApp.tsx, packages/ui-react/src/workbench/chrome-preferences.ts và manifest T014. Trên Framework 2bd0d82 khi nhấn F7, khung bị co về 0 × 0 vẫn giữ focus trên nút tách lớp. Chưa có lệnh toàn màn hình riêng.

Ca e2e/parity/SHELL-06.mjs kiểm F7 chuyển focus vào bản đồ, thanh vẫn hiện, khôi phục focus về khung lớp. Bắt đầu vẽ một điểm, F8, Shift+F11, thoát toàn màn hình và F8 lần nữa. Kiểm số đỉnh chưa lưu, chiều rộng, focus và trạng thái thanh ở từng bước. F7 và F8 giữ theo SPEC 029. Phím toàn màn hình GIS là Shift+F11 để F11 mặc định cho trình duyệt.

Dữ liệu giả trên Chromium desktop. Chưa đối chiếu trực tiếp QGIS 3.44, trình duyệt khác hoặc cửa sổ PWA trên Windows.
