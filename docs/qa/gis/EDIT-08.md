# EDIT-08 · Xung đột và đối soát

Result: DEV

Mô phỏng HTTP 409 và kiểm thao tác, mã đối tượng, loại thay đổi, nội dung và phiên bản. Ca PostGIS dùng hai lần ghi cùng phiên bản từ một tài khoản thử. Đối chiếu EWKB sau khi sửa biểu mẫu, sửa nhiều hàng, tính trường rồi khôi phục thuộc tính. Cần so sánh hai danh tính độc lập và kiểm đường hoàn tác chỉnh hình học trên máy chủ riêng.

T150 Kiểm riêng hoàn tác nét dở ở EDIT-02, không gọi API lịch sử, không tự ghi dữ liệu.

T183 · Với 409 ở lúc gửi lô, hộp nhập đã đóng sau khi lưu trên thiết bị. Bảng phải giữ tên vừa nhập. Kiểm cho tải bản nháp, hủy bỏ lô rồi mới xác nhận bỏ. Máy chủ chỉ nhận một yêu cầu ghi.

T189 · Chromium với từ chối 403, 409 cho lần ghi đầu. Đếm yêu cầu qua F5 và nối mạng, yêu cầu thử lại tường minh giữ nguyên operation_id, phiên bản và nội dung. Đối chiếu riêng lỗi 409 với PostGIS, không dùng quyền thật của Lotus.
