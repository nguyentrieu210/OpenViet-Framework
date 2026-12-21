# FLY-188–190 · Bình đồ ảnh bay trên trình duyệt
FR-1881 Trong chế độ tối ưu, cân từng kênh trên phần chồng hợp lệ trước khi tính sai khác cho Graph Cut. Không tính mẫu bão hòa, thiếu ảnh hoặc thiếu đồng thuận vào nghiệm. Dùng cùng hiệu chỉnh cho cả dải tần thấp và chi tiết.
FR-1882 Hạn chế biến dạng ở góc nhìn xiên theo tia camera của nhãn và vùng pha lân cận. Giữ nguyên DSM xuất, NoData, địa tham chiếu, chỉnh tay và chế độ cũ. Không dùng lại ô đang ghép từ thuật toán trước.
FR-1883 Giữ COLMAP WASM, bình sai và stereo đa góc, Worker, WebGPU tùy thiết bị và bộ nhớ cục bộ. Chạy không gửi ảnh. Giữ xuất WebP và GIS.
SC-1881 Trên Chromium với cảnh tổng hợp, giảm chênh màu giữa nguồn, giảm sai lệch diện tích của tia xiên, không đảo mặt. Ghi thời gian, không quy đổi ra độ chính xác thực địa. So sánh Metashape cần cùng ảnh, GCP kiểm độc lập, độ phủ, độ nét, đường nối và sai số ngang cùng lưới.
