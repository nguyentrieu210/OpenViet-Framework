# Hợp đồng tệp phiên bản 1
Thư mục dự án di động. project.json và images/N.jpg tạo thư mục dự án .ovfly. Không trích xuất đường dẫn do người dùng đặt. Thư mục kết quả .ovresult chứa report.json, dữ liệu xem trước và sản phẩm theo danh sách cho phép. Không tải nội dung HTML hoặc lệnh. Mọi thay đổi đầu vào tạo danh tính mới. Đóng gói riêng mỗi lần, không thay tệp đã có. Tách phần dư kiểm tra ra khỏi phép khớp. Kết quả không đạt chỉ có chẩn đoán và dữ liệu tương đối, không có bản đồ định vị.

Giao tiếp desktop dùng các hành động định kiểu. Chỉ tiến trình chủ sở hữu quyền đọc và ghi đường dẫn do người dùng chọn. Đích xuất bản do người dùng cấu hình riêng, trang hiện hành được cập nhật có điều kiện.

## Dự án liên kết phiên bản 2
project.json có version 2, danh sách ảnh giữ tên, SHA-256, vị trí và thông tin xem. Không lưu đường dẫn trong dự án. Liên kết cục bộ thuộc hồ sơ ứng dụng, khóa theo SHA-256 của tệp dự án. Chỉ thêm liên kết từ ảnh do người dùng chọn hoặc tệp trùng mã đã xác minh trong thư mục người dùng chọn lại. Lệnh chạy chuyển đường dẫn qua stdin UTF-8, giữ chỉ số gốc. Kiểm tra từng ảnh trước và sau tính toán. Tệp không có quyền cấp đường dẫn hoặc lệnh cho máy. Phiên bản 1 kèm ảnh vẫn mở được.
