# Đối chiếu trải nghiệm Flycam với Metashape Professional

Chủ máy ưu tiên giao diện desktop 5 bước theo phản hồi 16/12/2026. [Danh mục tính năng nhà sản xuất](https://www.agisoft.com/features/compare/) là nguồn đối chiếu về phạm vi. Mỗi nhóm cần kiểm thử riêng. Chưa có kết luận tương đương toàn bộ Metashape.

## Quy trình ảnh bay

| Bước | Thao tác | Bằng chứng nghiệm thu |
| --- | --- | --- |
| 1 · Chọn ảnh | Chọn nhiều tệp, thêm cả thư mục, lọc và chuyển ảnh, xem EXIF, kiểm tra GPS. Cây dự án và dải ảnh giữ đồng bộ. | Thử bản sao đổi tên, lỗi giải mã, ảnh không GPS. Lưu Windows rồi kiểm tra dự án không nhân đôi nguồn. Di chuyển ảnh, liên kết lại theo SHA-256. |
| 2 · Căn ảnh | Chọn tốc độ. Hệ tương đối để xem hình học, GPS để định vị sơ bộ hoặc mốc đo kèm điểm kiểm. | Chỉ căn ảnh có camera, điểm liên kết, sai số và danh sách chưa căn. Dừng và chạy lại. Không có DEM giả. |
| 3 · Tạo DEM | Tính chiều sâu, đám mây, mô hình bề mặt và ước tính địa hình. | Có DSM, DTM và đám mây màu. Không có bình đồ. Kiểm tra ô trống, hệ quy chiếu và cảnh báo dưới tán. |
| 4 · Tạo Ortho | Dùng lại mô hình căn và chiều sâu đã kiểm tra để dựng mặt và ghép ảnh trực giao. Có tùy chọn tạo lưới phủ ảnh. | Xem được bình đồ và các lớp cao độ, đo độ dài và diện tích. Dịch mốc kiểm 5 m phải chặn sản phẩm định vị. |
| 5 · Xuất | Mở thư mục, chọn tệp theo sản phẩm và báo cáo. Tùy chọn xuất bản web bằng S3. | Kiểm tra GeoTIFF, PLY, OBJ và WebP mở được. Kiểm tra truy cập và xử lý gián đoạn ở kho thử riêng. |

Ảnh và bản đồ dùng cùng hệ màu, phông chữ và điều khiển của Workbench. Một lần chạy tự động đi qua các tác vụ theo cấu hình. Bản web phục vụ kiểm tra ảnh, mốc, lưu gói di động, xem kết quả và chuyển sang GIS. Tính toán ngoại tuyến và công bố S3 ở bản desktop. Bộ thử gồm e2e/flycam.local.mjs, e2e/flycam.desktop.mjs, e2e/parity/EXT-03.mjs, test_flight.py và test_publish.py. Cần nghiệm thu máy Windows vật lý với chuyến bay thực trước khi xác nhận chất lượng ngoài hiện trường.

## Phạm vi mở rộng chưa nghiệm thu

| Nhóm | Điều kiện kiểm tra trước khi đánh dấu hoàn thành |
| --- | --- |
| Quản lý khảo sát | Tạo nhiều nhóm camera, bật tắt từng ảnh, ghép nhóm, định vị theo nhật ký bay, đo thanh chuẩn, phát hiện bia có và không mã. Đối chiếu sai số từng nhóm và mở lại giữ nguyên hiệu chuẩn. |
| Cảm biến | Có cảnh chuẩn riêng cho camera mắt cá, toàn cảnh cầu và trụ, nhiều camera, video, ảnh quét có dấu chuẩn, đa phổ, nhiệt, vệ tinh và LiDAR. Xác minh hiệu chuẩn, thời gian, kênh và tọa độ của từng loại. |
| Biên tập | Chọn, xóa, phân lớp và hoàn tác điểm 3D. Chỉnh bề mặt, mặt nạ, đường nối ảnh và bình đồ theo địa hình. So từng vùng trước và sau khi mở lại. |
| Phân tích | Đo nổi, thể tích theo mặt chuẩn, đường đồng mức, chỉ số cây trồng, nhận dạng đường điện. Đối chiếu với bộ có kết quả tham chiếu và đơn vị đã biết. |
| Mô hình và dữ liệu lớn | Kiểm tra lưới kín tùy góc nhìn, kết cấu vật liệu, mô hình phân cấp, tăng tốc GPU, hàng đợi nhiều dự án, xử lý cụm máy và đám mây. Đo thời gian, tài nguyên, tính nhất quán và khôi phục sau gián đoạn. |
| Tự động hóa và trình bày | Kiểm tra API, điều khiển không giao diện, lệnh theo lô, tích hợp Python và Java, kế hoạch bay, ảnh toàn cảnh, mô hình nhiều thời điểm, video đường bay ảo, PDF 3D và trình xem bàn giao độc lập. So kết quả xuất bằng công cụ khác. |

Việc cấp phép, dịch vụ thương mại và phần mềm độc quyền thuộc nhà cung cấp tương ứng. Không phát hành dưới nhãn hiệu của nhà cung cấp khác.
