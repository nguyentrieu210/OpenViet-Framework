Result: DEV

QGIS 3.44.16 Solothurn, QgsDistanceArea, WGS 84 XY, hai bán trục 6 371 008,8 m. Thửa thử năm đỉnh trong e2e/parity/EDIT-09.mjs được tạo từ trình duyệt, ghi qua PostGIS thử và đọc lại ba định dạng bằng OGR. Cả ba hình hợp lệ, bằng nhau về hình học, 55 275 445,952 m² và 29 638,084 m. Giao diện hiển thị 55,28 km² và 29,64 km. Mẫu ban đầu chỉ dùng mặt cầu.

### T170 · Phép đo và phương vị

Giữ chế độ cầu. Ellipsoid dùng GeographicLib WGS 84. Đo phẳng chuyển tọa độ bằng PROJ theo cấu hình GIS, gồm phép đổi VN-2000 đã dùng ở bảng tọa độ. Hiển thị theo mét, kilômét, hecta hoặc tự động. Góc của đoạn cuối tính từ Bắc thật hoặc Bắc lưới. Đổi chế độ không sửa đỉnh. Khoảng cách và góc khóa khi dựng hình vẫn tính theo mặt cầu.

Ca đối chiếu xuất measurements.json trong OVF_QGIS_STYLE_DIR. Chạy scripts/check-gis-measures.py với PyQGIS và đường dẫn thư mục này để so chiều dài mở, chu vi, diện tích và phương vị trên 21 mẫu. Kiểm trực tiếp năm phương pháp gồm cầu, ellipsoid và EPSG 32648, 9210, 3857. Chưa kiểm chứng toàn bộ múi chiếu hoặc dữ liệu khảo sát thực địa.

Đối chiếu PyQGIS 3.44.16 trên 21 mẫu của T170. Độ lệch lớn nhất cho chiều dài và chu vi dưới 0,000001 m, diện tích dưới 0,001 m², phương vị dưới 0,000001°. Đây là sai khác tính toán giữa hai phần mềm với cùng đầu vào tổng hợp. Độ chính xác vị trí ngoài thực địa còn phụ thuộc nguồn và tham số chuyển hệ.

### T173 · Bộ đối chiếu mở rộng

Đối chiếu 25 phương pháp trên 50 mẫu hai chiều, khu đất hai phần có lỗ. scripts/check-gis-measures.py so đường mở, chu vi, diện tích, phương vị theo QgsDistanceArea trên đúng tọa độ sau chiếu, so thêm measureArea và measurePerimeter của từng đa vùng. Ngưỡng đặt trước là 0,002 m, 0,1 m² và 0,000001 độ. Tái hiện góc 179,999999° ở xích đạo. Đối chiếu riêng sphericalInverse từ blob b850577d với từng cạnh cuối. Hai phiên project.read và project.edit thử Xem, thanh công cụ, DI, DIST, distance, measure distance, AREA, measure area, khóa khi vẽ và mất quyền trong lúc đo. Không có yêu cầu ghi hình học.

Cây thử 75e838569e497e5f0937317d23acbadca33aadf6. Trên 50 mẫu bổ sung của T173, QGIS 3.44.16 cho chênh lệch tuyệt đối lớn nhất dưới 0,000001 m về đường và chu vi, dưới 0,0001 m² về diện tích và dưới 0,000001° về hướng. Hai vai trò qua thử khởi chạy và thu hồi. Ca menu ở chiều cao 790 px chưa qua trong lần đầu, xem T176.
