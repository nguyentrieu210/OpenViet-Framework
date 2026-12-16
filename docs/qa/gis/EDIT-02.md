Result: DEV

Chromium, dự án mô phỏng theo e2e/gis-fixtures.mjs. Ca e2e/parity/EDIT-02.mjs so thao tác theo CoreMapTools và space-pan ở 0c49d376, bổ sung yêu cầu chốt chuột phải. Kiểm điểm, đường, vùng, di chuyển tạm không đổi số đo, thiếu đỉnh, tự cắt, xoay, hoàn tác, nhập tên và hủy không ghi. Đo cầu xấp xỉ, chưa nghiệm thu ellipsoid hoặc toàn bộ khóa khi sửa nhiều phần.

Ca tích hợp i7 dùng API Rust và PostGIS riêng. Tạo Thửa 1 bằng năm đỉnh nhập X/Y và khóa trục, ghi tên và ngày đo từ hộp thoại, kiểm số đo trong bảng thông tin và khôi phục hình sau tải lại. Tên, hình và diện tích đọc lại bằng QGIS trong EDIT-09. Tài khoản mô phỏng, không dùng dữ liệu khách hàng.

T150 Đo đường gồm ba đỉnh, lùi và tiến từ menu, thanh công cụ và Ctrl+K. Thoát công cụ thì khóa các lệnh.

### T167 · Bảng xem đối tượng

QgisWorkspace.tsx ở 0c49d376 đặt POINT, LINE, POLYGON trong Số hóa. LiveApp.tsx chỉ dựng inspector khi có dòng, FeatureInfo.tsx hỗ trợ tìm và sao chép trường. [Hướng dẫn QGIS 3.44](https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html) mô tả nút theo loại hình trên thanh số hóa. Đối chiếu QAction và trạng thái trước, trong, sau phiên sửa lớp điểm trong QGIS Desktop tạm.

Với lớp Điểm chụp Flycam mô phỏng, kiểm tra không có nút thêm trong Thuộc tính, tạo từ thanh công cụ, hủy hộp thoại, chọn, bỏ chọn, chuyển lớp và F5. Kiểm tra lọc không dấu, số 0, null, trường ngoài schema và quyền xuất bằng clipboard giả. Phiên bản web dùng quyền tạo trên lớp, khóa chỉnh sửa và xác nhận hình trước khi nhập thuộc tính.

T168 · Trên PostGIS dev, sau khi lưu vùng Thửa 1, dữ liệu đã ghi nhưng bảng tự đóng trước lần đọc lại. Giữ trạng thái tải từ thời điểm lên lịch làm mới. Ca thử làm chậm GET đối tượng sau khi thêm điểm và xác nhận chỉ một changeset. Đối chiếu vùng bằng năm đỉnh, tên, ngày đo và diện tích.

T169 · Điểm mới trong GIS desktop mở mẫu ngay khi nhấp trái trên bản đồ. Tắt Chốt nhanh để dùng nháp di chuyển được. Giữ xác nhận thủ công khi nhập số, sửa điểm cũ và dựng hình nhiều đỉnh. Kiểm cùng thao tác Space, hủy, lưu đúng một lần, giao dịch gián đoạn, xung đột, toàn màn hình và chuyển ứng dụng.
