# EXT-03 · Kiểm tra bộ ảnh và sản phẩm Flycam

Result: PARTIAL

SPEC 029 FR-074 T076, triển khai trong SPEC 030. Trên bản 526f07e, Chromium 141.0.7390.37, 1440 × 900, tài khoản quản trị giả lập, nạp hai JPEG cùng tên và tọa độ chụp cách nhau một giây, một JPEG thiếu GPS và một ảnh có NAD27. Thêm bản sao đổi tên của ảnh đầu. Bản cũ xuất 3 điểm thay vì 2. Tại 0c49d376 của OpenVietGis, PhotoWorkspacePanel.tsx hiển thị DUPLICATE_PHOTO.

Bản mới nhận diện nội dung theo SHA-256, giữ bản sao để rà soát và loại khi xử lý. Ca e2e/parity/EXT-03.mjs đọc lại GeoJSON với đúng 2 điểm 105,25° Đông và 10,5° Bắc, hai thời gian riêng. Kiểm tra chuyển lớp qua GIS tệp ở e2e/spatial-tools.local.mjs. Không gửi JPEG đến máy chủ.

Bằng chứng bổ sung về khống chế, điểm kiểm, ảnh trực giao, DSM, DTM, lưới và báo cáo tại [Flycam](../flycam.md). Kết quả thuộc môi trường phát triển. Chưa có đối chiếu đầy đủ với QGIS hoặc khảo sát thực địa, không dùng để ký đạt toàn bộ SPEC 029.

Giữ kiểm tra báo cáo ảnh bay WGS84 và sai số mốc 2D. Khi chuyển sang dự án trực tuyến, ba tệp JPEG gồm hai lần chụp và một bản sao chỉ tạo hai điểm chờ xác nhận. Hủy thao tác không tự lưu điểm.
