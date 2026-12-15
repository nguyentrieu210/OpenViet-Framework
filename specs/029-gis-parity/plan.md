# Kế hoạch thực hiện SPEC 029

Dùng một Framework React + Dockview, GIS online dùng API cùng origin, Rust và PostGIS, MapLibre cho vector. Tái sử dụng mẫu hiện có trước khi thêm thành phần. GIS tệp và phiên máy chủ là hai bộ thử riêng. Không khởi động hay sao chép nguyên frontend cũ. Chỉ dùng dữ liệu thử trong thư mục phiên riêng trên i7.

## Trình tự và phạm vi

1. Khóa mốc và quyền. Dùng bản ghi ID gốc và danh sách alias riêng. Đối chiếu SPEC 084, 085, 088, 103 với quyền hiện hành. Ghi tình huống thiếu adapter, tài khoản, provider hoặc thiết bị ngay khi kiểm kê.
2. SHELL và DOCK trước. Kiểm 12 dock trong projectPanels, khôi phục sau F5, kéo lệch, hai hàng công cụ, bản đồ toàn màn hình, quyền, độ trễ, phím và DPI. Giải quyết COLLAB-07/08 và EXT-11 trong cùng giai đoạn nền.
3. OUTPUT-06/07 và nguồn đặt trước xử lý. Đối chiếu SPEC 086, 090, 091, 101. Kiểm kiểu dữ liệu, chuyển hệ, biến đổi số và nguồn máy chủ. Sau đó STYLE, TABLE và EDIT theo 092. Dữ liệu nguồn, kiểu trình bày và bản nháp phải độc lập.
4. PROC đối chiếu 087, 089, 095. Xuất bản và in đối chiếu 093. Đóng gói oracle QGIS theo từng thuật toán có mã phiên bản. Dùng tính chất hình học, loại bỏ khác biệt do thứ tự bản ghi trước so sánh. Tách luồng dài thành công việc hủy được.
5. COLLAB, EXT, CAD, 3D, ảnh và offline theo 094, 096–100, 102, 103. Từng dự án giữ liên kết theo ID, không dùng tên hiển thị để cấp quyền.
6. Trước mỗi nhánh sửa, ghi task triển khai cụ thể với đúng đường dẫn trong repo sở hữu sau khi có ca tái hiện. Các task kiểm kê chỉ cho phép viết ca thử và bằng chứng. Tách thay đổi hợp đồng backend và giao diện nếu khác repo. Không tự mở quyền sửa hoặc triển khai.

## Chứng cứ

Chạy bộ kiểm tra danh mục rồi bộ đã giao. Đầu vào là trang dev cục bộ, hai tổ chức giả, nguồn PostGIS dev và nguồn ngoài mô phỏng. Kết quả theo mục có trạng thái thiếu, một phần, qua dev, chặn hoặc đạt đối chiếu. Đánh giá trực tiếp QGIS tách khỏi số test React. Kiểm tra release chỉ đọc sau khi có quyền riêng. Không dùng máy chủ thật để chạy test.

Verification: node scripts/verify-gis-parity.mjs
