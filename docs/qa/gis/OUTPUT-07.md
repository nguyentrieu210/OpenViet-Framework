Result: DEV

Ca e2e/parity/OUTPUT-07.mjs dùng Chromium và dữ liệu giả. So ExportDialog.tsx ở 0c49d376. Kiểm tải theo lựa chọn và toàn lớp 501 đối tượng, lớp trống, quyền bị thu hồi, phạm vi cột và bảo vệ ô CSV. Phân biệt tải tệp văn bản với xuất nhị phân có biên nhận từ máy chủ. Chưa nghiệm thu nhập lại từng định dạng, toàn bộ CRS, phạm vi khung nhìn, nhiều lớp hay GeoTIFF.

Trên i7 với gateway thử, API Rust và PostGIS độc lập, Chromium tạo polygon, tải ba tệp. QGIS 3.44.16 đọc GeoJSON 307 byte, GeoPackage 57 344 byte và SHP ZIP 986 byte thành một đối tượng mỗi tệp, tên Thửa 1, EPSG:4326. QgsGeometry.isGeosEqual xác nhận cùng hình học. Kích thước chỉ là số đo của mẫu. CSV, GPX, KML và DXF có kiểm tra nội dung trong trình duyệt, chưa có kiểm tra đọc lại độc lập.

T150 EXPORT gọi hộp thoại xuất dùng chung. Xem SHELL-01 để kiểm khi thay đổi quyền.

T153 Đối chiếu transfer/ImportLayerSelect và hợp đồng imports của Rust. Chọn tệp không tự gửi, kiểm lại sau chọn lớp, từ chối khi thiếu chấp thuận, mất biên nhận dùng lại operation_id và dữ liệu gốc trong cùng hộp thoại. Tải lên lưu tài sản trong dự án kể cả khi hủy nhập. Giới hạn 8 MiB gồm multipart. Ở mốc 9b9297b chưa khôi phục thao tác sau khi đóng hộp thoại hoặc F5. Chưa nghiệm thu tất cả mã hóa, CRS, Z/M, dữ liệu lỗi và phiên thật.

Mốc 9b9297b với gateway 729bcfd5 trên i7 và mẫu tổng hợp. Xuất và nhập lại đủ GeoJSON, GeoPackage, SHP ZIP. Mỗi lớp có một Polygon, EPSG:4326 và giữ Thửa 1. Thử lại cùng yêu cầu, cả ba cùng trả mã tác vụ ban đầu. Tra cứu không dấu trên API Rust trả 3 lớp và 3 đối tượng, đọc lại được ba hình gốc. Chưa dùng dữ liệu thật.

T154 Kiểm F5 khi mất biên nhận, xem lại tài sản trên máy chủ, yêu cầu chọn lại lớp và phê duyệt chuyển đổi, không cho đổi tên trước khi gửi lại cùng mã. Chỉ trong phiên tab đang mở. Không khôi phục sau đóng tab, xóa dữ liệu trình duyệt hoặc chuyển thiết bị.

T155 · Chuẩn bị ba tệp xuất cùng tên map47 trong thư mục mẫu riêng. Chạy python3 scripts/check-gis-transfer.py <thư mục>/map47 <thư mục trống>/inspection.gpkg trong QGIS 3.44.16. Đối chiếu ID theo id, ovg_feature_id và OVG_FID thay vì fid tự sinh. Kiểm hình học, tên và CRS. Với inspection.gpkg phải có hai lớp XY, một XYZ và một XYM. Chỉ xác nhận hai lớp XY. Đọc lại riêng từng lớp qua mã OV-75, so chữ có dấu, số nguyên, null, hệ lưu và tọa độ sau đổi hệ. Lớp có Z/M đang bị từ chối, chưa hỗ trợ lưu các chiều này.

Đợt proc-output trên f54fefb: đọc lại độc lập CSV, KML, GPX và DXF. Ca OUTPUT-07 mã hóa lớp điểm, đường và vùng có lỗ với chữ có dấu, số nguyên, null và ký tự XML. Khi đặt OVF_QGIS_STYLE_DIR, ca ghi tệp ra thư mục đó. Chạy `python scripts/check-gis-transfer.py --text <thư mục>` trong QGIS 3.44.3-Solothurn, GDAL 3.11.4 trên i7. CSV qua delimitedtext giữ _id, tên, số nguyên, null và hình. CSV không mang CRS, bộ đọc được báo EPSG:4326. KML qua LIBKML giữ _id, tên, hình và EPSG:4326. Thuộc tính KML về văn bản, null thành rỗng. GPX giữ tên và hình, không có mã đối tượng. DXF giữ hình XY, vùng thành các vòng khép kín, không có thuộc tính và CRS. Bản trước đợt này thiếu mã đối tượng trong KML, DXF bị đọc thành 3D vì ghi Z bằng 0. Đã sửa layerExport.ts. GeoTIFF chưa có tải xuống raster dự án.
