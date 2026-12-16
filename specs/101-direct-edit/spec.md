# SPEC 101 · Số hóa trực tiếp
FR-001 Từ thanh bản đồ hiện có, dùng WASM để tạo điểm, đường, vùng, chèn, di chuyển, gỡ đỉnh, khôi phục và làm lại nháp, khép vòng và phát hiện tự cắt. Cho dịch và xoay hình đơn trong bản đồ theo mét chiếu và góc. Giữ nguyên bước Áp dụng, mã và thuộc tính.
FR-002 Tính bắt đỉnh, cạnh, trung điểm, giao và vuông góc, khóa trục, hướng, độ dài và tọa độ tương đối tại máy. Giữ ưu tiên, loại cạnh kề, sai số màn hình và góc nghiêng. Dự phòng khi trình duyệt chặn WASM.
FR-003 Chạy xem trước chia đường và vùng, ghép, thêm gỡ lỗ và thành phần trên hình XY trong worker. Kiểm tra phương án sửa topology và xóa tập chọn. Không hạ chiều, không tự ghi. Lớp vượt giới hạn hoặc không đủ điều kiện tính cục bộ vẫn có luồng cũ. Máy chủ giữ quyền kiểm tra toàn lớp, phiên bản và biên nhận.
FR-004 Giữ lưu cục bộ và đồng bộ 092 cho chỉnh sửa đơn. Các thao tác nhiều đối tượng tiếp tục giao dịch nguyên tử sau xác nhận. Không lưu ngầm khi hủy hay mất quyền.
SC-001 Đối chiếu đầu ra, thao tác chuột và bàn phím, lỗi hình, khôi phục, cắt, ghép và các ca đồng bộ bằng dữ liệu giả.
FR-005 Khi mất phản hồi hoặc có xung đột, kiểm tra nội dung bản nháp đã lưu, giữ khóa chờ đối soát và không tự gửi lần hai theo SPEC 092.
