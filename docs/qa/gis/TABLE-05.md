# TABLE-05 · Bảng thuộc tính

Result: DEV

Đối chiếu API E03 editing/mod.rs, một changeset tối đa 2.000 FID. Dán theo mã, xem trước, chặn dòng lỗi, không gửi hình, không tự gửi lại khi mất biên nhận. Ca UI dùng hai điểm tổng hợp, lần ghi bị ngắt. Đối chiếu giao dịch, xung đột và hoàn tác bằng PostGIS dev riêng. Cần kiểm tra hai người dùng đồng thời độc lập.

API 277af6fb chuyển hình qua ST_AsGeoJSON khi đảo giao dịch. Trên PostGIS thử nghiệm, EWKB đổi sau khi đảo hai hàng. Bảng ghi lần khôi phục thành giao dịch thuộc tính mới, liên kết bằng mã trong tóm tắt. Không gán reverted_from_changeset_id giả. So sánh EWKB trước và sau trên cả hai hướng. Phạm vi này chưa sửa cơ chế đảo hình gốc của máy chủ.
