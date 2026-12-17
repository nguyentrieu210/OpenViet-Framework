# DOCK-08 · Chủ đề bản đồ và nhóm độc quyền

Result: DEV

Mốc ccefede chưa có chủ đề, ẩn Ranh giới trên khung chính làm khung phụ giảm từ hai lớp xuống một. Đối chiếu map-themes.ts và map-themes.test.ts tại OpenVietGis 0c49d376. Chủ đề và thứ tự vẽ riêng theo tài khoản, tổ chức và dự án trên trình duyệt. Giới hạn 20 chủ đề, mỗi chủ đề tối đa 100 lớp đọc được. Chỉ khôi phục theo mã lớp, nguồn và phiên bản cấu trúc. Nếu có lớp đã mất quyền hoặc đổi cấu trúc, từ chối áp dụng mới toàn bộ chủ đề. Không sao chép hàng dữ liệu, quyền chọn hoặc khóa cá nhân. Lưu bản đồ là thao tác riêng để chia sẻ trạng thái hiển thị và nhóm qua dự án.

Chromium với dịch vụ mô phỏng, dự án hai lớp. Lưu Trạm và Thửa đất, đổi màu, tải lại và kiểm lớp đang hiện ở cả hai khung. Hủy xóa rồi xóa chủ đề, số lớp vẫn là hai. Nhóm Khảo sát bật độc quyền, đổi tên Đo vẽ, hiện tất cả, lưu và mở lại, chỉ một lớp được chọn. Tắt độc quyền cho phép hiện lại cả hai. Thử vai trò đọc không được lưu dự án và từ chối chủ đề khi mất quyền đọc.

Đối chiếu trực tiếp PyQGIS 3.44.16-Solothurn trên i7 bằng QgsLayerTreeGroup.setIsMutuallyExclusive và QgsMapThemeCollection. Chọn Ranh giới tự ẩn Điểm khảo sát, chuyển giữa hai chủ đề đổi đúng lớp. Xóa Thửa đất vẫn còn hai lớp. Ghi QGZ rồi mở lại còn Trạm và cờ độc quyền của Đo vẽ. QGIS lưu danh sách chủ đề trong QGZ. Bản web dùng chủ đề cá nhân trên thiết bị. Chưa kiểm đồng bộ nhiều thiết bị hoặc trình đơn native.

Bộ thử riêng Rust/PostGIS 277af6fb trên i7. Nhóm Đợt 1 lưu độc quyền, lưu hai chủ đề Mốc đầu, Mốc cuối. Sau F5 chọn chủ đề Mốc đầu ở khung phụ vẫn giữ Cột mốc B trên bản đồ chính. Thử riêng với phản hồi 403 giả lập khi bật lớp ẩn, cả hai khung gỡ dữ liệu bị từ chối và giữ lớp được phép.

Lệnh HIDE, SHOW · CoreMapTools.tsx ở 0c49d376 có HIDE ẩn lớp đang chọn và SHOW hiện tất cả lớp. Trên main f54fefb, Ctrl+K chưa nhận hai bí danh này. Bản sửa đăng ký layer.hide, layer.show_all với cùng thao tác của ô hiển thị và nút Hiện tất cả lớp. Ca thứ năm của e2e/parity/DOCK-08.mjs chạy trên Chromium với dữ liệu giả lập: HIDE ẩn Ranh giới và giữ Điểm khảo sát, lớp đã ẩn không còn lệnh HIDE. SHOW hiện lại lớp và tự tắt khi mọi lớp đã hiện. Số ghi GIS bằng 0.
