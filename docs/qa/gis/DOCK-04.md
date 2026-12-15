# DOCK-04 · Quản lý nguồn

Result: DEV

Trên 1599f3d menu Cơ sở dữ liệu chỉ có Trình duyệt, Bảng thuộc tính và Công cụ PostGIS. Đối chiếu DsmPanes.tsx tại 0c49d376 và hợp đồng external_sources.rs, provider_native/mod.rs tại 277af6f. Trong phiên Framework, chỉ mở lớp PostGIS thuộc dự án và kết nối máy chủ đã duyệt. Chỉ mở bản xem trước nguồn ngoài theo cấu hình máy chủ. Chưa nạp nguồn ngoài vào dự án.

Chromium với lớp vùng chỉ đọc, mẫu ở 4326 và bảng tọa độ 3857, hủy khi dữ liệu đến chậm, mở lại và kiểm tra CRS hiển thị. Dữ liệu gốc giữ nguyên. Tối đa một trang 500 đối tượng, bảng tám hàng đầu. Kiểm tra thêm WFS mô phỏng, provider bị vô hiệu, sai mã kết nối, phiên bản, CRS và phạm vi. Trong lab Rust/PostGIS riêng trên i7 đã xem trước lớp điểm, đổi tọa độ sang mét, mở lớp trên bản đồ và kiểm tra EPSG:3857 trên thanh trạng thái.

Chưa có đối chiếu QGIS trực tiếp, dịch vụ ngoài thật, từng provider của DsmPanes hoặc phép biến đổi theo điểm khống chế. Quản lý tài khoản nguồn ngoài thuộc máy chủ.

Đối chiếu trên i7 tại 3f8a02e với QgsCoordinateTransform EPSG:4326 → EPSG:3857 của QGIS 3.44.16-Solothurn. Ngưỡng 0,01 m của SPEC 029. Cả ba điểm nằm trong ngưỡng.

| Kinh, vĩ độ | QGIS (m) | Bảng xem trước (m) |
|---|---|---|
|108.432, 11.935|12070595.0257, 1338311.8803|12070595.03, 1338311.88|
|108.438, 11.942|12071262.9426, 1339108.3441|12071262.94, 1339108.34|
|108.445, 11.939|12072042.1791, 1338767.0000|12072042.18, 1338767.00|
