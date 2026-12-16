# Hồ sơ nghiệm thu GIS desktop

Chưa đủ bằng chứng để công bố ngang frontend cũ và QGIS. Bảng này dẫn đến từng hồ sơ hiện hành. Đọc dòng `Result` của hồ sơ để biết mức kiểm chứng. Lệnh `node scripts/spec-gate.mjs status` tổng hợp hồ sơ theo nhiệm vụ. Khi rà toàn bộ, chọn T086.

Mốc rà trong môi trường riêng trên i7 có 83 bộ thử, sáu hồ sơ đạt đối chiếu SHELL-02, SHELL-04, DOCK-01, DOCK-02, EDIT-07, EDIT-09 và 77 hồ sơ DEV. Mã đối chiếu cũ là 0c49d376. Dữ liệu đều do bộ thử tạo. Các ca Chromium có mô phỏng dịch vụ. Một số luồng đã chạy thêm với PostGIS thật ở dev như xử lý vùng, lịch sử, khôi phục dự án và nạp điểm ảnh bay. Đây chưa phải kiểm chứng dữ liệu thực tế của khách hàng.

QGIS 3.44.16 đọc được QGS và QGZ cấu hình, mỗi tệp có hai lớp bộ nhớ trống EPSG:5899. GeoPackage EPSG:9210 có hai đối tượng, khoảng cách tới điểm kiểm là 0 m. So 72 phép chiếu cùng tham số với PROJ cho sai khác dưới 0,01 m. Phép so số này không chứng nhận độ chính xác khảo sát.

Trên bản 5f26120, ba lượt mỗi cỡ 1280, 1440, 1920 trong Chromium dùng SwiftShader có p95 cao nhất 29,7 ms. Đây là số đo môi trường mô phỏng, chưa đo GPU máy người dùng và dịch vụ ảnh vệ tinh thật.

Mốc 7751967 đã qua 139 ca chức năng và lưu hai chế độ gom cụm, bản đồ nhiệt trên PostGIS dev. Ca mở lại lớp sau F5 từng vượt 5 giây khi máy đang tải cao và đạt khi chạy lại cùng ngưỡng. Cần đo thêm ca này.

Mốc 2ee03ea đã kiểm trực tiếp trên QGIS 3.44.16 với 14 tệp kiểu điểm, 12 tệp kiểu đường và 16 tệp kiểu vùng. Sau khi sửa bảy trường hợp hiển thị sai, cả 42 phép đối chiếu ký hiệu đều đạt. Chưa so mọi hiệu ứng hay kết quả từng pixel.

Mốc a4561f3 qua 98 ca đơn vị, 144 ca chức năng, một ca hiệu năng và luồng PostGIS dev riêng. Lệnh EXPORT, MODELER, UNDO và REDO được thử theo ngữ cảnh của từng công cụ.

Mốc a8dec76 qua 103 ca đơn vị, 150 ca chức năng và một bài đo hiệu năng. Đã mô phỏng tải lại trang khi mất phản hồi. Trong PostGIS dev, gửi lại cùng thao tác cho GeoJSON, GeoPackage và Shapefile ZIP nhận lại cùng biên nhận. Chưa mô phỏng mất phản hồi với phiên đăng nhập thật.

Mốc ab59806 qua 104 ca đơn vị, 150 ca chức năng và bài đo ngắn. QGIS 3.44.16 đối chiếu mã đối tượng, chữ có dấu, hình và EPSG:4326 trên ba tệp GeoJSON, GeoPackage, SHP ZIP. Với GeoPackage bốn lớp, PostGIS dev lưu hai lớp XY đổi hệ 4326 → 3857 và 3857 → 4326, đọc lại OV-75, số 17, Thửa Đất và null. Hai lớp PointZ và PointM nằm ngoài tập nhập được. Chưa hỗ trợ lưu Z/M.

Mốc 6ea0e38 có cùng tệp web đã dựng với ab59806. Trong Chromium trên i7 với ảnh mô phỏng, ba lần kéo 10 giây ở mỗi chiều rộng 1280, 1440 và 1920 px có p95 cao nhất lần lượt 28,6 ms, 29 ms và 28,1 ms. Không ghi nhận khung trống theo bộ lấy mẫu. Chưa có số đo GPU vật lý và ảnh Google thật.

Bản 50695e9 trên i7 đã qua 107 ca đơn vị, 179 ca chức năng và một phép đo hiệu năng. So 21 mẫu đo với PyQGIS theo năm phương pháp trong EDIT-09. EXT-03 đã dựng lại cảnh 8 ảnh và so GeoTIFF, lưới, mốc kiểm với dữ liệu tổng hợp. Dịch một điểm kiểm 5 m làm hủy xuất sản phẩm. Còn thiếu bộ ảnh thực được cấp phép.

## Các việc còn mở

- Đối chiếu từng lệnh, bí danh, bố cục, bàn phím và quyền trên cùng kịch bản desktop. Đo kéo và đổi mức ở ba độ phân giải, tách GPU phần mềm với GPU tham chiếu.
- So từng kiểu hình, quy tắc ký hiệu, đầu ra xử lý, cấu trúc tệp, bản in và sai số trên cùng đầu vào. Kiểm tra tình huống mất quyền, xung đột và mất mạng.
- Với ảnh bay và dữ liệu 3D, cần đối chiếu ảnh trực giao và DSM từ ảnh thực đã cấp phép, kiểm tra đọc phân cấp theo vùng. Đánh giá riêng các thiết bị, bộ cung cấp và plugin chưa có trên host web.

| Mã và hồ sơ | Yêu cầu | Kiểm tra | Phạm vi |
|---|---|---|---|
| [SHELL-01](SHELL-01.md) | FR-001 | [Ca thử](../../../e2e/parity/SHELL-01.mjs) | Một lệnh trên các bề mặt GIS |
| [SHELL-02](SHELL-02.md) | FR-002 | [Ca thử](../../../e2e/parity/SHELL-02.mjs) | Sắp xếp thanh công cụ |
| [SHELL-03](SHELL-03.md) | FR-003 | [Ca thử](../../../e2e/parity/SHELL-03.mjs) | Tìm kiếm trong dự án |
| [SHELL-04](SHELL-04.md) | FR-004 | [Ca thử](../../../e2e/parity/SHELL-04.mjs) | Thanh trạng thái bản đồ 2D |
| [SHELL-05](SHELL-05.md) | FR-005 | [Ca thử](../../../e2e/parity/SHELL-05.mjs) | Phím tắt và giao diện GIS |
| [SHELL-06](SHELL-06.md) | FR-006 | [Ca thử](../../../e2e/parity/SHELL-06.mjs) | Tập trung bản đồ và toàn màn hình |
| [SHELL-07](SHELL-07.md) | FR-007 | [Ca thử](../../../e2e/parity/SHELL-07.mjs) | Khôi phục dự án |
| [SHELL-08](SHELL-08.md) | FR-008 | [Ca thử](../../../e2e/parity/SHELL-08.mjs) | Ranh giới phiên GIS |
| [DOCK-01](DOCK-01.md) | FR-009 | [Ca thử](../../../e2e/parity/DOCK-01.mjs) | Kích thước các cạnh |
| [DOCK-02](DOCK-02.md) | FR-010 | [Ca thử](../../../e2e/parity/DOCK-02.mjs) | Ghép tab, cửa sổ nổi và hồ sơ bố cục |
| [DOCK-03](DOCK-03.md) | FR-011 | [Ca thử](../../../e2e/parity/DOCK-03.mjs) | Trình duyệt PostGIS |
| [DOCK-04](DOCK-04.md) | FR-012 | [Ca thử](../../../e2e/parity/DOCK-04.mjs) | Quản lý nguồn |
| [DOCK-05](DOCK-05.md) | FR-013 | [Ca thử](../../../e2e/parity/DOCK-05.mjs) | Nhóm lớp nhiều cấp |
| [DOCK-06](DOCK-06.md) | FR-014 | [Ca thử](../../../e2e/parity/DOCK-06.mjs) | Thao tác trên dòng lớp |
| [DOCK-07](DOCK-07.md) | FR-015 | [Ca thử](../../../e2e/parity/DOCK-07.mjs) | Chú giải và bộ lọc cây |
| [DOCK-08](DOCK-08.md) | FR-016 | [Ca thử](../../../e2e/parity/DOCK-08.mjs) | Chủ đề bản đồ và nhóm độc quyền |
| [DOCK-09](DOCK-09.md) | FR-017 | [Ca thử](../../../e2e/parity/DOCK-09.mjs) | Thứ tự vẽ và camera khung phụ |
| [DOCK-10](DOCK-10.md) | FR-018 | [Ca thử](../../../e2e/parity/DOCK-10.mjs) | Gỡ lớp và vòng đời nguồn |
| [STYLE-01](STYLE-01.md) | FR-019 | [Ca thử](../../../e2e/parity/STYLE-01.mjs) | Hộp thoại Thuộc tính lớp |
| [STYLE-02](STYLE-02.md) | FR-020 | [Ca thử](../../../e2e/parity/STYLE-02.mjs) | Ký hiệu lớp và chú giải |
| [STYLE-03](STYLE-03.md) | FR-021 | [Ca thử](../../../e2e/parity/STYLE-03.mjs) | Kiểu lớp và biểu thức |
| [STYLE-04](STYLE-04.md) | FR-022 | [Ca thử](../../../e2e/parity/STYLE-04.mjs) | Kiểu lớp và biểu thức |
| [STYLE-05](STYLE-05.md) | FR-023 | [Ca thử](../../../e2e/parity/STYLE-05.mjs) | Kiểu lớp và biểu thức |
| [STYLE-06](STYLE-06.md) | FR-024 | [Ca thử](../../../e2e/parity/STYLE-06.mjs) | Thuộc tính lớp |
| [STYLE-07](STYLE-07.md) | FR-025 | [Ca thử](../../../e2e/parity/STYLE-07.mjs) | Thuộc tính lớp |
| [STYLE-08](STYLE-08.md) | FR-026 | [Ca thử](../../../e2e/parity/STYLE-08.mjs) | Thuộc tính lớp |
| [STYLE-09](STYLE-09.md) | FR-027 | [Ca thử](../../../e2e/parity/STYLE-09.mjs) | Kiểu lớp và biểu thức |
| [TABLE-01](TABLE-01.md) | FR-028 | [Ca thử](../../../e2e/parity/TABLE-01.mjs) | Bảng thuộc tính |
| [TABLE-02](TABLE-02.md) | FR-029 | [Ca thử](../../../e2e/parity/TABLE-02.mjs) | Bảng thuộc tính |
| [TABLE-03](TABLE-03.md) | FR-030 | [Ca thử](../../../e2e/parity/TABLE-03.mjs) | Bảng thuộc tính |
| [TABLE-04](TABLE-04.md) | FR-031 | [Ca thử](../../../e2e/parity/TABLE-04.mjs) | Bảng thuộc tính |
| [TABLE-05](TABLE-05.md) | FR-032 | [Ca thử](../../../e2e/parity/TABLE-05.mjs) | Bảng thuộc tính |
| [TABLE-06](TABLE-06.md) | FR-033 | [Ca thử](../../../e2e/parity/TABLE-06.mjs) | Bảng thuộc tính |
| [TABLE-07](TABLE-07.md) | FR-034 | [Ca thử](../../../e2e/parity/TABLE-07.mjs) | Bảng thuộc tính |
| [TABLE-08](TABLE-08.md) | FR-035 | [Ca thử](../../../e2e/parity/TABLE-08.mjs) | Bảng thuộc tính |
| [EDIT-01](EDIT-01.md) | FR-036 | [Ca thử](../../../e2e/parity/EDIT-01.mjs) | Điều hướng |
| [EDIT-02](EDIT-02.md) | FR-037 | [Ca thử](../../../e2e/parity/EDIT-02.mjs) | Result: DEV |
| [EDIT-03](EDIT-03.md) | FR-038 | [Ca thử](../../../e2e/parity/EDIT-03.mjs) | Bản nháp và biên nhận |
| [EDIT-04](EDIT-04.md) | FR-039 | [Ca thử](../../../e2e/parity/EDIT-04.mjs) | Bắt dính |
| [EDIT-05](EDIT-05.md) | FR-040 | [Ca thử](../../../e2e/parity/EDIT-05.mjs) | Quy tắc hình học |
| [EDIT-06](EDIT-06.md) | FR-041 | [Ca thử](../../../e2e/parity/EDIT-06.mjs) | Biên tập nhiều hình |
| [EDIT-07](EDIT-07.md) | FR-042 | [Ca thử](../../../e2e/parity/EDIT-07.mjs) | Số hóa |
| [EDIT-08](EDIT-08.md) | FR-043 | [Ca thử](../../../e2e/parity/EDIT-08.mjs) | Xung đột và đối soát |
| [EDIT-09](EDIT-09.md) | FR-044 | [Ca thử](../../../e2e/parity/EDIT-09.mjs) | Result: PASS |
| [PROC-01](PROC-01.md) | FR-045 | [Ca thử](../../../e2e/parity/PROC-01.mjs) | Xử lý không gian |
| [PROC-02](PROC-02.md) | FR-046 | [Ca thử](../../../e2e/parity/PROC-02.mjs) | Xử lý không gian |
| [PROC-03](PROC-03.md) | FR-047 | [Ca thử](../../../e2e/parity/PROC-03.mjs) | Xử lý không gian |
| [PROC-04](PROC-04.md) | FR-048 | [Ca thử](../../../e2e/parity/PROC-04.mjs) | Xử lý không gian |
| [PROC-05](PROC-05.md) | FR-049 | [Ca thử](../../../e2e/parity/PROC-05.mjs) | Xử lý không gian |
| [PROC-06](PROC-06.md) | FR-050 | [Ca thử](../../../e2e/parity/PROC-06.mjs) | Mô hình xử lý vector |
| [PROC-07](PROC-07.md) | FR-051 | [Ca thử](../../../e2e/parity/PROC-07.mjs) | Hiển thị raster |
| [PROC-08](PROC-08.md) | FR-052 | [Ca thử](../../../e2e/parity/PROC-08.mjs) | Xử lý raster |
| [PROC-09](PROC-09.md) | FR-053 | [Ca thử](../../../e2e/parity/PROC-09.mjs) | Điểm khống chế |
| [PROC-10](PROC-10.md) | FR-054 | [Ca thử](../../../e2e/parity/PROC-10.mjs) | GIS desktop |
| [OUTPUT-01](OUTPUT-01.md) | FR-055 | [Ca thử](../../../e2e/parity/OUTPUT-01.mjs) | GIS desktop |
| [OUTPUT-02](OUTPUT-02.md) | FR-056 | [Ca thử](../../../e2e/parity/OUTPUT-02.mjs) | GIS desktop |
| [OUTPUT-03](OUTPUT-03.md) | FR-057 | [Ca thử](../../../e2e/parity/OUTPUT-03.mjs) | GIS desktop |
| [OUTPUT-04](OUTPUT-04.md) | FR-058 | [Ca thử](../../../e2e/parity/OUTPUT-04.mjs) | GIS desktop |
| [OUTPUT-05](OUTPUT-05.md) | FR-059 | [Ca thử](../../../e2e/parity/OUTPUT-05.mjs) | GIS desktop |
| [OUTPUT-06](OUTPUT-06.md) | FR-060 | [Ca thử](../../../e2e/parity/OUTPUT-06.mjs) | Trao đổi hệ tọa độ và dự án |
| [OUTPUT-07](OUTPUT-07.md) | FR-061 | [Ca thử](../../../e2e/parity/OUTPUT-07.mjs) | Result: DEV |
| [OUTPUT-08](OUTPUT-08.md) | FR-062 | [Ca thử](../../../e2e/parity/OUTPUT-08.mjs) | Trao đổi hệ tọa độ và dự án |
| [COLLAB-01](COLLAB-01.md) | FR-063 | [Ca thử](../../../e2e/parity/COLLAB-01.mjs) | Cảnh 3D |
| [COLLAB-02](COLLAB-02.md) | FR-064 | [Ca thử](../../../e2e/parity/COLLAB-02.mjs) | Tham chiếu CAD |
| [COLLAB-03](COLLAB-03.md) | FR-065 | [Ca thử](../../../e2e/parity/COLLAB-03.mjs) | Giữ không gian làm việc |
| [COLLAB-04](COLLAB-04.md) | FR-066 | [Ca thử](../../../e2e/parity/COLLAB-04.mjs) | Xem trước thay đổi trong trợ lý |
| [COLLAB-05](COLLAB-05.md) | FR-067 | [Ca thử](../../../e2e/parity/COLLAB-05.mjs) | Trao đổi theo đối tượng |
| [COLLAB-06](COLLAB-06.md) | FR-068 | [Ca thử](../../../e2e/parity/COLLAB-06.mjs) | Quản lý tiện ích chính thức |
| [COLLAB-07](COLLAB-07.md) | FR-069 | [Ca thử](../../../e2e/parity/COLLAB-07.mjs) | Bảng lệnh |
| [COLLAB-08](COLLAB-08.md) | FR-070 | [Ca thử](../../../e2e/parity/COLLAB-08.mjs) | Đo khi kéo |
| [COLLAB-09](COLLAB-09.md) | FR-071 | [Ca thử](../../../e2e/parity/COLLAB-09.mjs) | Mất kết nối khi sửa |
| [EXT-01](EXT-01.md) | FR-072 | [Ca thử](../../../e2e/parity/EXT-01.mjs) | Khôi phục lớp vector |
| [EXT-02](EXT-02.md) | FR-073 | [Ca thử](../../../e2e/parity/EXT-02.mjs) | Khảo sát và ERP |
| [EXT-03](EXT-03.md) | FR-074 | [Ca thử](../../../e2e/parity/EXT-03.mjs) | Kiểm tra bộ ảnh |
| [EXT-04](EXT-04.md) | FR-075 | [Ca thử](../../../e2e/parity/EXT-04.mjs) | Công bố và kết nối |
| [EXT-05](EXT-05.md) | FR-076 | [Ca thử](../../../e2e/parity/EXT-05.mjs) | Liên kết vào dự án |
| [EXT-06](EXT-06.md) | FR-077 | [Ca thử](../../../e2e/parity/EXT-06.mjs) | Kho bản sao Cloud |
| [EXT-07](EXT-07.md) | FR-078 | [Ca thử](../../../e2e/parity/EXT-07.mjs) | Tuyến và dấu trang |
| [EXT-08](EXT-08.md) | FR-079 | [Ca thử](../../../e2e/parity/EXT-08.mjs) | Đám mây điểm và lưới |
| [EXT-09](EXT-09.md) | FR-080 | [Ca thử](../../../e2e/parity/EXT-09.mjs) | Bộ cung cấp |
| [EXT-10](EXT-10.md) | FR-081 | [Ca thử](../../../e2e/parity/EXT-10.mjs) | Số nhà và đối tác |
| [EXT-11](EXT-11.md) | FR-082 | [Ca thử](../../../e2e/parity/EXT-11.mjs) | Đọc theo vùng |
| [EXT-12](EXT-12.md) | FR-083 | [Ca thử](../../../e2e/parity/EXT-12.mjs) | Hướng dẫn GIS |

Mốc 2a863fe đã qua 99 ca đơn vị, 148 ca chức năng, một ca hiệu năng và luồng PostGIS dev riêng. Ca Mốc A sau F5 từng vượt 5 giây khi chạy đồng thời và qua khi chạy riêng cùng mã, chưa xác định nguyên nhân. Thực đo QGIS Desktop 3.44.16 xem DOCK-01 và STYLE-01.

Mốc 9b9297b qua 102 ca đơn vị, 150 ca chức năng, một ca hiệu năng và 13 ca Rust của gateway. Đối chiếu luồng nhập ba định dạng trên PostGIS dev tại OUTPUT-07. QGIS 3.44.16 kiểm tra 72 điểm chuyển hệ và 42 tệp kiểu. Chưa có bằng chứng đồng bộ hai chiều với QGIS Desktop.

Mốc f016a03 qua 104 ca đơn vị, 155 ca chức năng, một ca hiệu năng và PostGIS dev riêng. Đã thử cửa sổ nổi, hai màn hình ảo Chromium, kiểm đích và đóng cửa sổ khi mất quyền. Còn thiếu màn hình vật lý và PWA cài độc lập. T158 thêm đối chiếu chọn theo lớp và camera Địa cầu tại DOCK-06, DOCK-09.

Mốc f1c276b qua 104 ca đơn vị, 159 ca chức năng, một ca hiệu năng, luồng tích hợp và PostGIS dev. Bốn ca mới dùng Chromium với dữ liệu giả lập, đối chiếu thứ tự màu và chọn trên Địa cầu tại DOCK-06 và DOCK-09. T159 bổ sung đối chiếu thanh điều hướng và camera trong QGIS Desktop. Bước duyệt tổng hợp yêu cầu tệp hồ sơ và ca thử khớp đúng cây Git đã kiểm.

Mốc be142ec qua bộ kiểm tra 104 ca đơn vị, 159 ca chức năng, 1 ca hiệu năng và tích hợp. Đo QGIS Desktop 3.44.16 trong phiên trống trên i7, xem SHELL-02, SHELL-04 và DOCK-06. Ghi riêng phép đo native, chưa kết luận đạt toàn bộ ba tiêu chí.

Mốc 6c8e387 qua 104 ca đơn vị, 160 ca chức năng, một ca hiệu năng, tích hợp và PostGIS dev. SHELL-02 kiểm thanh nổi sau Esc, mất focus, pointercancel, gắn lại và F5. T161 kiểm thêm F7 và F8 khi Địa cầu tải chậm.

T162 · Tiếp tục rà bộ lọc vùng nhìn theo 0c49d376 và thứ tự vẽ riêng. Dùng DOCK-07, DOCK-09, STYLE-03 và OUTPUT-03 trên cùng cây. Các ca với dữ liệu mô phỏng không thay thế kiểm tra quyền thật.

T165 mở rộng STYLE-04, STYLE-05 và OUTPUT-03 với dải zoom, nhãn từng đối tượng, kiểm tra phiên bản và khung in. Cần nghiệm thu trên dữ liệu được cấp quyền và máy in thực.
