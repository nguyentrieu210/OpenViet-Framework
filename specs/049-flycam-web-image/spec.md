# 049 · Đóng gói web có trình xem Flycam
US1 Đóng gói giao diện từ cây Git sạch khi worker Flycam nhập mẫu HTML dạng văn bản.
FR-001 Giữ một nguồn mẫu tại tools/flycam/viewer.html cho trình duyệt và bộ công cụ Flycam.
FR-002 Hai bước build giao diện Framework phải có tệp ở đúng đường dẫn tương đối. Không chép cả thư mục công cụ hoặc thay đổi API, proxy và thông tin xác thực.
SC-001 Cả hai Dockerfile tạo được ảnh từ mã đã stage, có index và tài nguyên JavaScript, không gặp lỗi phân giải mẫu khi chạy Vite.
