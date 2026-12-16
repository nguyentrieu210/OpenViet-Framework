# STYLE-04 · Kiểu lớp và biểu thức

Result: DEV

Đặt nhãn điểm, trung điểm đường và vùng có lỗ. Thử va chạm. Đối chiếu xem trước NULL, lỗi kiểu, chữ hoa tiếng Việt, trường lạ và kết quả sau F5.

Chạy bằng `node scripts/verify-gis.mjs` trong vùng dev trên i7. Dữ liệu tổng hợp. Cần đối chiếu riêng với máy chủ và hồ sơ nghiệm thu.

T164 · Bản cũ dùng hình bản đồ trong LayoutDesigner, xử lý neo ở label-viewport.ts. Đối chiếu thêm hai vùng trùng nhau theo thứ tự lớp và ưu tiên, nhãn chỉ từ lựa chọn khi in. Chưa so từng phông trên máy in hay quy tắc nhãn theo dải thu phóng của label-rules.ts.

### T165 · Nhãn theo tỷ lệ

Dùng STYLE-04 để đặt hai dải kề nhau, chặn chồng lấn, kiểm tra nội dung tiếng Việt khi mở lại, trên địa cầu và trong bố cục. Thử gắn nhãn riêng, xoay 30°, đổi nguồn, đọc cảnh báo và xóa cấu hình cũ. Đối chiếu thủ công đường dẫn và hộp tránh va chạm khi phóng to trên màn hình thực.
