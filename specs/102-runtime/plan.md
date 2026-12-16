Cụm 102–112. Đối chiếu SPEC 101. Dùng Rust và bộ đệm tuyến tính, Worker theo phiên, OPFS cho tệp tự chọn. Tauri dùng cùng web/dist. Đo cùng dãy 1.000, 10.000 và 50.000 đỉnh trên bản gốc và bản tích hợp.
Verification: node scripts/verify-runtime.mjs

Kiểm tra Node và Chromium bằng mã tại 8ede7df và cây tích hợp. Báo trung vị và p95 cho sửa, kiểm tra đường và thời gian nạp riêng. Canvas 2D dùng dữ liệu giả và có đọc lại một điểm ảnh, không phải FPS MapLibre. Dữ liệu thử không phải hồ sơ địa chính.
Cổng ngoại tuyến chỉ lưu hai tài nguyên công khai được đặt phiên bản trong /assets/. Không có quyền đọc nguồn PostGIS khi ngoại tuyến. Liên kết dấu trang là quyền truy cập trên cùng hồ sơ trình duyệt. Lưu dữ liệu cá nhân trên thiết bị riêng.
Rust lưu đường nháp và chỉ mục, React giữ bản chiếu bất biến và các mốc khôi phục khi không có WASM. Chèn giữa đường hoặc thay toàn hình cần lập lại chỉ mục. MapLibre chỉ nhận cập nhật từng hình khi mã và kiểu vẽ ổn định. WebView Tauri dùng web/dist và cho phép wasm-unsafe-eval. Bộ thử native không thay thế kiểm tra đóng gói từng hệ điều hành.
