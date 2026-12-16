# SPEC 091 · Phân tích ngay trong trình duyệt

Trong GIS mở **Công cụ PostGIS → Trên máy**. Chọn thẻ theo dữ liệu cần xử lý. Đổi thẻ hoặc đóng hộp thoại sẽ dừng tác vụ. Các phép tính không ghi dữ liệu vào dự án.

- **VN-2000** chuyển từng cặp tọa độ theo hai chiều với WGS84. Chọn mã EPSG đúng hồ sơ. Thứ tự kinh độ, vĩ độ hoặc Đông, Bắc. Dùng phép chuyển bảy tham số của dự án ở độ cao 0. Phạm vi 100–120° Đông, 0–26° Bắc và đúng múi. Trước khi lập hồ sơ địa chính cần đối chiếu mốc thực địa.
- **Raster / DEM** đọc GeoTIFF gốc hướng Bắc, có EPSG và điểm neo tại đầu lưới. Tối đa 256 MiB, 8 triệu ô, rộng 32.768 cột và 32 băng. Thiết bị ít RAM nên cắt nhỏ ảnh trước. Dùng giá trị gốc đã hiệu chuẩn. NDVI dùng cận hồng ngoại rồi đỏ, NDWI dùng xanh lá rồi cận hồng ngoại. Mẫu số 0 trả NoData. Phép trừ dùng A trừ B trong cùng tệp.
- **Địa hình** yêu cầu độ cao theo mét và lưới chiếu mét. Horn 3 × 3, độ dốc theo độ, hướng xuống dốc tính từ Bắc theo chiều kim đồng hồ. Mặt phẳng không có hướng. Bóng đổ mô phỏng chiếu sáng 315° cao 45°, giá trị 0–255. Bỏ viền một ô và vùng thiếu lân cận. Kết quả Float32 một băng, NoData NaN. Đọc theo dải, có lề, giữ mảng kết quả trong RAM.
- **Toàn lớp** kiểm tra hình học và cộng số đo mặt cầu cho từng hình 2D hợp lệ, gồm cả các phần chồng lấn. Không giới hạn ở vùng nhìn, không tải toàn bộ một lần. Đọc 500 bản ghi mỗi trang, dừng nếu không khớp số lượng, quyền hoặc phiên bản. Giới hạn 20.000 đỉnh mỗi đối tượng. Dùng PostGIS khi vượt giới hạn hoặc cần ghi lớp mới.

## Kiểm tra tại dev
Dùng môi trường SPEC 090, Node 26, pnpm 12.21.0 và Playwright Chromium. Chạy lệnh trong plan sau khi cài workspace theo lockfile. Rust 1.89.0 và giới hạn 64 MiB bộ nhớ tuyến tính như SPEC 090. GeoTIFF.js giải mã và đóng gói tệp. WASM xử lý giá trị ô và hình học. Bộ thử so sánh 63 cặp trên 21 mã với proj4, 50.001 đường giả lập qua 101 trang, lỗi quyền, lặp con trỏ, hủy, NoData và các hàng giáp biên 256 và 512. Sai khác với cùng tham số tính toán không đại diện độ chính xác ngoài thực địa.
