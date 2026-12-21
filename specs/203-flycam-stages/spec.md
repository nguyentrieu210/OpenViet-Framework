# Flycam · chạy tiếp theo công đoạn
FR-2031 Khi bật tự lưu, lưu dữ liệu WebSfM trong kho riêng theo dự án. Sau mỗi bước đã ghi xong, công bố mốc trong bản tự lưu của chủ dự án. Khôi phục ảnh gốc qua quyền cũ hoặc chọn lại theo FR-1173. Không tự sao chép ảnh gốc.
FR-2032 Dùng lại kết quả hoàn tất theo thứ tự tìm điểm, ghép điểm, bình sai, độ sâu, điểm dày, DSM, trực ảnh, lưới. Tận dụng nhật ký theo ảnh và theo cặp khi có. Bước chưa hoàn tất không có mốc nhỏ hơn được chạy lại. Không ghép mốc sai phiên bản, cấu hình, ảnh, tài khoản hoặc trạng thái thiếu dữ liệu. Chỉ dọn kho riêng khi hoàn tất ghi kết quả hoặc xóa bản lưu.
FR-2033 Ghi rõ bước được khôi phục và thời gian thực chạy. Giữ luồng không tự lưu, chọn lại ảnh, xem kết quả và quyền dừng của SPEC 202.
SC-2031 Trong Chromium so sánh chạy liền và dừng/khôi phục qua từng mốc với bộ GPS mẫu. Đếm bước thực chạy, kiểm tra kết quả và xóa kho sau khi hoàn tất.
