# SPEC 114: Bản PostGIS đã tải trong cửa sổ GIS
- Mở bản vector đã mã hóa trong cửa sổ đang làm việc, đúng chủ bản, tổ chức và dự án. Mật khẩu chỉ trong phiên; không vào URL, nhật ký hay lưu bền.
- Các sửa đổi được phép lưu bền trên thiết bị trước. Chỉ đồng bộ sau khi xác minh quyền, danh tính và phiên bản; không tự gửi lại lô đã đánh dấu gửi nếu chưa tra được biên nhận.
- Giữ bản khi mất mạng, xung đột và lỗi cho tới khi người dùng xử lý. Không đóng bản còn nội dung chưa lưu. Giữ lối dự phòng SPEC 113 khi chưa thể tải trang GIS.
- Giai đoạn này không bao gồm raster, nền, CAD, mở nguội giao diện chính hay toàn bộ thao tác chỉnh sửa online. Kiểm thử bằng dự án giả lập.

FR-1141: Không bỏ mất chỉnh sửa gõ thêm trong khi lần ghi mã hóa trước đang chạy. Chỉ báo đã lưu và cho rời khi bản mới nhất đã được ghi; nếu mất mạng, mở lại trong phiên sẽ đọc bản đã ghi từ thiết bị.
SC-1141: Kiểm thử Chromium với khóa ghi tạm giữ, nhập hai phiên bản liên tiếp, mở lại bản khi ngoại tuyến và xác nhận chỉ đồng bộ phiên bản sau.
