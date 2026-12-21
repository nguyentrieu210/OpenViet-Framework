# FLY-197 · Tài nguyên xử lý ảnh
FR-1971 Trên trang Flycam cô lập, chạy Rust/WASM Rayon qua bộ nhớ chung. Giữ đường xử lý không cô lập. Điều phối theo CPU, số ảnh và RAM, giới hạn theo cấu hình người dùng. Không tạo một nhóm Rayon cho từng cặp ảnh.
FR-1972 Ưu tiên WebGPU khi yêu cầu, giữ kiểm tra khớp CPU và dự phòng khi thiết bị không khả dụng. Tách phần mềm khỏi thiết bị vật lý khi có thông tin.
FR-1973 Trong hộp tiến độ hiện số worker có việc, luồng Rayon đã khởi tạo, bộ nhớ WASM đo được và lượt gửi WebGPU. Tách ngân sách khỏi số đo. Không suy diễn phần trăm hệ thống. Dừng lấy mẫu sau khi đóng hoặc hủy.
SC-1971 Lưu thời gian từng bước, số đo theo bước. So cùng ảnh GPS và đầu ra. Kiểm tra chạy không cô lập, thu gọn và mở lại, không gửi ảnh ra ngoài.
