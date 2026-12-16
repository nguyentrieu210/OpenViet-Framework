# SPEC 091 — Phân tích cục bộ trong OpenVietGIS
FR-001 Người dùng đổi hai chiều WGS84 và VN-2000 địa lý, UTM 48N/49N hoặc TM-3 theo danh mục dự án. Nhập kinh độ trước vĩ độ, hoặc Đông trước Bắc. Ghi rõ đơn vị, từ chối ngoài múi và cảnh báo giới hạn khi dùng cho địa chính.
FR-002 Đọc GeoTIFF tại thiết bị, chọn băng, tính thống kê, chỉ số chênh lệch chuẩn hóa (NDVI, NDWI), hiệu hai băng, xem trước và tải kết quả kèm tham chiếu không gian. Không tải tệp lên máy chủ. Không dùng ảnh hiển thị làm dữ liệu độ cao.
FR-003 Với DEM theo mét trên lưới phẳng hướng Bắc, tính độ dốc, hướng dốc và bóng địa hình. Tôn trọng NoData, kích thước ô, lân cận giáp ranh và biên ảnh. Từ chối đơn vị không xác định.
FR-004 Đọc toàn lớp đang được phép theo trang, kiểm tra hình học, tổng chiều dài, chu vi, diện tích và số bản ghi rỗng. Không phụ thuộc giới hạn vùng chọn. Dừng khi quyền, phiên bản hoặc tổng số thay đổi. Không công bố kết quả một phần khi lỗi.
FR-005 Không ghi dự án. Có tiến độ, hủy, giới hạn bộ nhớ, báo lỗi và giữ luồng PostGIS. Không mặc định chuyển dữ liệu cục bộ sang máy chủ.
SC-001 Đối chiếu tọa độ với cấu hình proj4 của dự án, cao độ mặt phẳng biết trước, raster có lỗ, toàn lớp trên 50.000 đối tượng và Chromium với dịch vụ giả trước khi phát hành.
