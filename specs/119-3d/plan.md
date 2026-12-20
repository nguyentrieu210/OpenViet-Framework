Dùng lại bộ đọc GIS và hàm đo Flycam. Tải lười trong Workbench. Kiểm tra kiểu, dựng web, chạy Chromium và kiểm tra khôi phục.
Verification: node scripts/verify-3d.mjs

### Cách vận hành và nghiệm thu
Mở ứng dụng trong Workbench, chọn CRS rồi thêm tệp. Lớp có EPSG riêng phải cùng hệ với cảnh. Dùng Công cụ trong Flycam để chuyển cloud.ply. Trong GIS chọn nguồn đám mây rồi mở 3D. Đường và vùng đo xuất theo WGS84, người dùng duyệt nhập khi làm việc với dự án trực tuyến.

Cảnh theo tài khoản và tổ chức. OPFS ghi tệp bất biến trước rồi thay bản kê. Bật Cloud để đẩy bổ sung các tệp mới và phiên bản bản kê, khi có mạng trở lại thì kiểm tra lại. Bản mới nhất có thể nạp khi cảnh trống. Không tự hợp nhất hai cảnh khác máy, không xóa bản sao Cloud khi gỡ lớp. Các phép đo tạm không lưu vào bản kê.

LAS lớn và PLY điểm XYZ đọc từng khối, lấy mẫu tối đa 500.000 điểm trước khi chia octree. Phép chọn chỉ áp dụng cho mẫu hiển thị. LAZ dùng bộ giải mã GIS giới hạn 2 triệu điểm đầu vào, 100.000 điểm mẫu. Lưới và LAZ tối đa 128 MiB, DEM một kênh hướng Bắc tối đa 4 triệu ô vuông. Khối lượng theo tâm ô nguồn trong đa giác nên diện tích tính khối lượng có thể lệch diện tích hình học. 3D Tiles chỉ đọc GLB gốc. Không tải URL ngoài. Cảnh tối đa 24 lớp và 5 triệu đỉnh.

Trên i7 chạy với OVF_SPATIAL_DIR trỏ đến thư mục chứa bản 3d cũ và OVF_LEGACY_GIS trỏ đến checkout có mẫu LAZ. Chromium SwiftShader, cửa sổ 1440 × 900, PLY nhị phân XYZ float32. Tính thời gian từ chọn tệp đến khung hình sau khi giao diện nhận lớp. FPS ước lượng bằng 24 lần xoay, heap là JS ở trang chính, không đo tổng RAM hay VRAM. Kiểm tra Drive qua API giả lập và không ghi dữ liệu người dùng.
