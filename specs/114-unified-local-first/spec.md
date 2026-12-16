# SPEC 114: Bản PostGIS đã tải trong cửa sổ GIS
- Mở bản vector đã mã hóa trong cửa sổ đang làm việc, đúng chủ bản, tổ chức và dự án. Mật khẩu chỉ trong phiên; không vào URL, nhật ký hay lưu bền.
- Các sửa đổi được phép lưu bền trên thiết bị trước. Chỉ đồng bộ sau khi xác minh quyền, danh tính và phiên bản; không tự gửi lại lô đã đánh dấu gửi nếu chưa tra được biên nhận.
- Giữ bản khi mất mạng, xung đột và lỗi cho tới khi người dùng xử lý. Không đóng bản còn nội dung chưa lưu. Giữ lối dự phòng SPEC 113 khi chưa thể tải trang GIS.
- Giai đoạn này không bao gồm raster, nền, CAD, đầy đủ công cụ giao diện chính khi mở nguội hay toàn bộ thao tác chỉnh sửa online. Kiểm thử bằng dự án giả lập.

FR-1141: Không bỏ mất chỉnh sửa gõ thêm trong khi lần ghi mã hóa trước đang chạy. Chỉ báo đã lưu và cho rời khi bản mới nhất đã được ghi; nếu mất mạng, mở lại trong phiên sẽ đọc bản đã ghi từ thiết bị.
SC-1141: Kiểm thử Chromium với khóa ghi tạm giữ, nhập hai phiên bản liên tiếp, mở lại bản khi ngoại tuyến và xác nhận chỉ đồng bộ phiên bản sau.

FR-1142: Sau khi tải bản vector, khi không mở được máy chủ thì URL GIS thông thường có thể mở bản đồ cục bộ đã mã hóa ngay tại địa chỉ đó. Không cache trang đăng nhập, API, dữ liệu dự án hoặc phiên. Nếu URL chỉ định dự án, chỉ mở bản đúng mã tổ chức và dự án. Yêu cầu mật khẩu của bản tải; giữ thay đổi mới khi đã đóng và mở lại trình duyệt. Khi có mạng, người dùng quay về giao diện đăng nhập để đồng bộ theo quy tắc hiện có. Giao diện lạnh là bộ công cụ ngoại tuyến gọn, không phải toàn Workbench; giữ lối 113 nếu bộ ứng dụng chưa được lưu.
SC-1142: Đóng và mở lại hai lần bằng cùng hồ sơ Chromium, cả khi mất mạng; kiểm tra URL không đổi, mật khẩu sai không mở, bản chỉnh sửa được lưu bền và URL web ngoài GIS không nhận giao diện này.

SC-1143: Trình duyệt phải đọc và đồng bộ qua API GIS dùng PostGIS thử nghiệm, không chỉ qua client mô phỏng. Khi phản hồi ghi bị ngắt sau lúc PostGIS đã ghi, chỉ tra biên nhận và so số lần ghi thực. Đo riêng mở bản tải, lưu bền và kết nối lại; số đo mẫu thử không phải cam kết hiệu năng hiện trường.
