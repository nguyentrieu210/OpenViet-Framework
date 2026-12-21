# PERF-008, PERF-018 • Điều phối chồng lớp
FR-2061 Giữ thứ tự đối tượng và thuộc tính khi chia lớp A cho các worker độc lập. Chỉ chia phép cắt và các phép giao, trừ theo từng đối tượng. Mỗi worker nhận đầy đủ lớp B. Không chia các phép cần hợp nhất toàn lớp.
FR-2062 Không khởi tạo Rayon cho chồng lớp thông thường nếu chi phí bộ nhớ chung lớn hơn lợi ích. Dự phòng tuần tự với lớp nhỏ, lớp điểm, mặt nạ nhỏ hoặc quá lớn, máy ít RAM hay thiếu số lượng bản ghi.
SC-2061 So sánh từng byte GeoJSON và các trường nguồn trên Chromium, giữ giới hạn dữ liệu, quyền và thao tác hủy.
