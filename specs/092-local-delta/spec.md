# SPEC 092 • Lưu cục bộ và đồng bộ thay đổi
FR-001 Người dùng có thể lưu thêm, sửa thuộc tính, di chuyển và xóa trên lớp vector đã mở khi mất kết nối. Chỉ báo đã lưu khi giao dịch cục bộ hoàn tất. Hiển thị bản nháp trên dữ liệu đã tải.
FR-002 Mỗi tài khoản và dự án có một lô cho một nguồn, một phiên bản nội dung và lược đồ. Gộp chỉnh sửa lặp, loại thêm rồi xóa. Sau ba giây rảnh, khi đủ 100 đối tượng, khi có mạng hoặc khi yêu cầu, gửi một changeset cho phần thay đổi. Giữ nguyên hợp đồng thuộc tính đầy đủ.
FR-003 Không ghi đè khi phiên bản thay đổi. Không phát lại giao dịch chưa rõ kết quả. Kiểm tra quyền máy chủ. Không hiển thị bản nháp khác tài khoản. Cho phép đối soát, tải bản nháp và bỏ sau xác nhận.
SC-001 Kiểm tra gộp, cách ly, mất mạng, tải lại, tranh chấp, biên nhận và bản dựng trình duyệt.
FR-004 Một nút Lưu thay đổi hoặc Xác nhận xóa. Mọi lần lưu kể cả Enter phải ghi cục bộ trước rồi tự đồng bộ. Nếu kho lỗi giữ biểu mẫu, báo lỗi và không gửi trực tiếp.
