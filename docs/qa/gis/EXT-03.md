# EXT-03 · Kiểm tra bộ ảnh và sản phẩm Flycam

Result: DEV

SPEC 029 FR-074 T076, triển khai trong SPEC 030. Trên bản 526f07e, Chromium 141.0.7390.37, 1440 × 900, tài khoản quản trị giả lập, nạp hai JPEG cùng tên và tọa độ chụp cách nhau một giây, một JPEG thiếu GPS và một ảnh có NAD27. Thêm bản sao đổi tên của ảnh đầu. Bản cũ xuất 3 điểm thay vì 2. Tại 0c49d376 của OpenVietGis, PhotoWorkspacePanel.tsx hiển thị DUPLICATE_PHOTO.

Bản mới nhận diện nội dung theo SHA-256, giữ bản sao để rà soát và loại khi xử lý. Ca e2e/parity/EXT-03.mjs đọc lại GeoJSON với đúng 2 điểm 105,25° Đông và 10,5° Bắc, hai thời gian riêng. Kiểm tra chuyển lớp qua GIS tệp ở e2e/spatial-tools.local.mjs. Không gửi JPEG đến máy chủ.

Bằng chứng bổ sung về khống chế, điểm kiểm, ảnh trực giao, DSM, DTM, lưới và báo cáo tại [Flycam](../flycam.md). Kết quả thuộc môi trường phát triển. Chưa có đối chiếu đầy đủ với QGIS hoặc khảo sát thực địa, không dùng để ký đạt toàn bộ SPEC 029.

Giữ kiểm tra báo cáo ảnh bay WGS84 và sai số mốc 2D. Khi chuyển sang dự án trực tuyến, ba tệp JPEG gồm hai lần chụp và một bản sao chỉ tạo hai điểm chờ xác nhận. Hủy thao tác không tự lưu điểm.

### T171 · Dựng và đối chiếu độc lập

Dùng Python 3.12 với thư viện tools/flycam/requirements.txt và FLYCAM_KERNEL trỏ đến bộ xử lý Rust, gọi scripts/fixture-gis-flight.py với một đường dẫn mới, chỉ cho dữ liệu thử. Sau đó gọi scripts/check-gis-flight.py từ PyQGIS với thư mục này ở chế độ chỉ đọc. So riêng bảy mốc, điểm kiểm độc lập và kết quả từ chối khi dịch M6. QGIS đọc GeoTIFF qua GDAL. Đọc chỉ số tam giác và đỉnh trực tiếp từ OBJ, không coi đó là thử trình hiển thị 3D của QGIS.

Lượt 16/12 trên i7, mã Flycam ở 50695e911c79146c405871be3282a92a513c974c, ovg-processing 277af6fb062c72a25c0ddd7d5a3c72eefc68d053. 8/8 ảnh, 10.555 điểm liên kết. PyQGIS 3.44.16 đọc đúng EPSG:32648, ảnh trực giao RGBA, DSM, DTM cùng kích thước 318 × 266, ô 0,17173 m. Mỗi mốc có ảnh không trong suốt. Trong vùng 5 × 5 ô quanh từng mốc, trung vị DSM sai dưới 0,14 m. DTM ở M5 và M6 sai dưới 0,11 m. OBJ có 65.077 đỉnh và 127.047 tam giác, đỉnh gần nhất cách từng mốc dưới 0,10 m theo mặt phẳng và lệch cao dưới 0,14 m. Các tệp đám mây điểm, lưới, kết cấu và ảnh khớp SHA-256 của báo cáo.

Hai điểm kiểm cho RMSE ngang 0,0000933 m và đứng 0,0003884 m trên cảnh tổng hợp có tiêu cự biết trước. Dịch M6 về đông 5 m làm RMSE ngang tăng lên 3,535565 m. M5 giữ nguyên. Mô hình, tỉ lệ, góc và độ dịch không đổi. Thư mục bị từ chối chỉ có báo cáo. Số điểm và sai số có thể thay đổi theo lần dựng. Không dùng số liệu này để kết luận về độ chính xác ngoài thực địa. Chưa có đối chiếu ảnh thực được cấp phép hoặc luồng plugin ảnh bay của QGIS.
