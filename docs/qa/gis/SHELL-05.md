# SHELL-05 · Phím tắt và giao diện GIS

Result: DEV

FR-005, T007, T114. Mốc 526f07e chỉ hiện bốn mục Thiết lập. Phím mặc định gắn trực tiếp vào Desktop và màu chọn cố định. Đối chiếu hotkeys.ts trong cây 0c49d376 và feature-matrix.md. A đổi giữa công cụ di chuyển và chọn. F7 ưu tiên mở kiểu khi dòng lớp đang có tiêu điểm. Chỗ khác F7 bật tắt khung. Phím Ctrl+K, Space, Esc và các thao tác nhập, điều khiển bản đồ, biên tập theo ngữ cảnh được giữ riêng.

Có 43 mục gán phím. Đường thực thi dùng CommandRegistry đang hoạt động, kiểm lại trạng thái và quyền ở lúc gọi. Hỗ trợ đổi, gỡ từng phím và khôi phục mặc định. Màu chọn trên bản đồ 2D độc lập với kiểu lớp. Mở bảng màu chung của Framework qua AppearanceProvider. Tùy chọn phím và màu chọn tách theo tổ chức và tài khoản tại trình duyệt. Cỡ biểu tượng, hiển thị và bố cục thanh tách thêm theo dự án.

Chromium 1440 × 900, hai danh tính mô phỏng cùng tổ chức. Gán Alt+B, G, đổi màu, ẩn hàng dưới, đổi cỡ rồi F5. B vẫn có F6, A, hai hàng và màu cam ban đầu. Trở về A giữ thiết lập. Đặt lại từng phần và kiểm tra SVG của đối tượng đang chọn. Hủy, cảnh báo F8 đã dùng, chặn Ctrl+K, phím lặp, IME, trường nhập, thay đổi ở tab khác và chuyển sang chỉ đọc. Kiểm tra cảnh báo khi quyền tạo lớp mất qua trạng thái vô hiệu hóa trên toolbar, kết quả Ctrl+K và hộp thoại không mở khi nhấn phím.

Bản thử đầu hiển thị nền trắng ngay cả khi Workbench tối. Đưa dialog vào vùng thừa hưởng biến CSS của GIS. Chạy lại với sáng, tối, hồng sáng và bạc hà tối, kiểm độ tương phản chữ tối thiểu 4,5 trên nền hộp thoại, nút Áp dụng và ô phím, kiểm tra Esc trả tiêu điểm. Mẫu tối bạc hà đo được nền #232324, chữ #e0e9f3. Ca màu sau F5 đợi hai lớp tải đủ ba đối tượng trước khi nhấn PageDown.

PyQGIS 3.44.16-Solothurn, QgsShortcutsManager với hai QAction thử, xác định F8 đã có chủ, F6 → Alt+B → F6. Bộ thử Chromium với Rust 277af6fb và PostGIS biệt lập đổi phím bảng và cỡ thanh, tải lại, chọn vùng, kiểm tra màu #a5258b rồi mở bảng có Thửa 1. Lưu bản đồ vẫn vô hiệu khi chỉ thay đổi tùy chọn.

Còn mở kiểm chứng từng lệnh và tổ hợp với QGIS Desktop native, bố cục bàn phím khác và hai tài khoản OpenViệt ID thực. Cấu hình GIS riêng chưa đồng bộ sang thiết bị khác. API workbench-layout tại mốc máy chủ chỉ chấp nhận dữ liệu bố cục Dockview được kiểm tra. Không lưu cấu hình phím vào dự án dùng chung.
