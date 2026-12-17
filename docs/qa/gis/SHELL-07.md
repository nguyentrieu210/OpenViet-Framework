# SHELL-07 · Khôi phục dự án

Result: DEV

Nguồn cũ tại 0c49d376, apps/frontend/src/LiveApp.tsx lưu camera theo không gian làm việc. Trên i7, kiểm tra Chromium bằng dự án mô phỏng. Đặt tỷ lệ 1/50000, xoay 33°, nghiêng 5°, đổi tâm, bật lưới và công cụ di chuyển. Đổi quyền thành chỉ đọc rồi tải lại. Xác nhận các thông số được phục hồi, nút sửa bị khóa, không khôi phục đối tượng hoặc bản nháp. Chỉ lưu camera và công cụ xem theo người dùng, tổ chức và dự án trên thiết bị khi rời trang hay gỡ khung. Cấu hình camera cá nhân được ưu tiên một lần khi mở.

Cần kiểm chứng khi trình duyệt bị đóng đột ngột, thao tác nhiều dự án đồng thời và so sánh trực tiếp với QGIS.

Mốc f54fefb · Bổ sung ca đổi dự án trong e2e/parity/SHELL-07.mjs, dùng thêm một dự án rỗng trong API giả lập. Khi đang vẽ dở một đỉnh, ô chọn Dự án bị khóa. Hủy nét vẽ thì mở lại. Tắt hiển thị một lớp để có thay đổi hiển thị chưa lưu, rồi chọn dự án khác thì hiện hỏi "Bỏ thay đổi hiển thị chưa lưu?". Từ chối thì vẫn ở dự án cũ với hai lớp. Đồng ý thì sang dự án rỗng, không còn lớp nào. Không ghi dữ liệu. Chưa đối chiếu với QGIS vì i7 không có màn hình X để chạy QGIS Desktop.
