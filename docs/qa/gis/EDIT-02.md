Result: DEV

Chromium, dự án mô phỏng theo e2e/gis-fixtures.mjs. Ca e2e/parity/EDIT-02.mjs so thao tác theo CoreMapTools và space-pan ở 0c49d376, bổ sung yêu cầu chốt chuột phải. Kiểm điểm, đường, vùng, di chuyển tạm không đổi số đo, thiếu đỉnh, tự cắt, xoay, hoàn tác, nhập tên và hủy không ghi. Đo cầu xấp xỉ, chưa nghiệm thu ellipsoid hoặc toàn bộ khóa khi sửa nhiều phần.

Ca tích hợp i7 dùng API Rust và PostGIS riêng. Tạo Thửa 1 bằng năm đỉnh nhập X/Y và khóa trục, ghi tên và ngày đo từ hộp thoại, kiểm số đo trong bảng thông tin và khôi phục hình sau tải lại. Tên, hình và diện tích đọc lại bằng QGIS trong EDIT-09. Tài khoản mô phỏng, không dùng dữ liệu khách hàng.

T150 Đo đường gồm ba đỉnh, lùi và tiến từ menu, thanh công cụ và Ctrl+K. Thoát công cụ thì khóa các lệnh.

### T167 · Bảng xem đối tượng

QgisWorkspace.tsx ở 0c49d376 đặt POINT, LINE, POLYGON trong Số hóa. LiveApp.tsx chỉ dựng inspector khi có dòng, FeatureInfo.tsx hỗ trợ tìm và sao chép trường. [Hướng dẫn QGIS 3.44](https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html) mô tả nút theo loại hình trên thanh số hóa. Đối chiếu QAction và trạng thái trước, trong, sau phiên sửa lớp điểm trong QGIS Desktop tạm.

Với lớp Điểm chụp Flycam mô phỏng, kiểm tra không có nút thêm trong Thuộc tính, tạo từ thanh công cụ, hủy hộp thoại, chọn, bỏ chọn, chuyển lớp và F5. Kiểm tra lọc không dấu, số 0, null, trường ngoài schema và quyền xuất bằng clipboard giả. Phiên bản web dùng quyền tạo trên lớp, khóa chỉnh sửa và xác nhận hình trước khi nhập thuộc tính.

T168 · Trên PostGIS dev, sau khi lưu vùng Thửa 1, dữ liệu đã ghi nhưng bảng tự đóng trước lần đọc lại. Giữ trạng thái tải từ thời điểm lên lịch làm mới. Ca thử làm chậm GET đối tượng sau khi thêm điểm và xác nhận chỉ một changeset. Đối chiếu vùng bằng năm đỉnh, tên, ngày đo và diện tích.

T169 · Điểm mới trong GIS desktop mở mẫu ngay khi nhấp trái trên bản đồ. Tắt Chốt nhanh để dùng nháp di chuyển được. Giữ xác nhận thủ công khi nhập số, sửa điểm cũ và dựng hình nhiều đỉnh. Kiểm cùng thao tác Space, hủy, lưu đúng một lần, giao dịch gián đoạn, xung đột, toàn màn hình và chuyển ứng dụng.

### T186 và T187 · Đối chiếu tạo đối tượng và sửa đỉnh

Ở d702cd32415ded5180e6456cc14354b905f99db0, QGIS Desktop 3.44.16 và Chromium 141 đã thực hiện cùng chuỗi nhấp trên lớp thử, đầu tiên hủy, sau đó lưu. Nút mActionAddFeature trong mDigitizeToolBar đổi theo lớp. Ba hộp thoại QgsAttributeDialog và ba hộp Đối tượng mới xuất hiện ngay khi đặt điểm hoặc nhấp phải để kết thúc đường và vùng. Hủy không ghi. Xác nhận tạo đúng một hình có lần lượt 1, 3 và 5 tọa độ tính cả điểm đóng vòng. Không so vị trí tuyệt đối giữa hai khung nhìn khác nhau. Web kiểm thêm quyền đọc, ẩn lớp và khóa qua F5.

Bản đối chiếu thường trực dùng scripts/check-gis-capture-desktop.py trong hồ sơ QGIS trống, OVF_DISPOSABLE_QGIS=1. Phần XY dùng chung bộ tọa độ với e2e/parity/EDIT-02.mjs, dịch điểm đầu đến 108.439, 11.941, chèn và xóa điểm ở giữa đường, sửa vòng trong ở 1.25, 1.125 rồi kiểm phần còn lại. Dung sai tối đa 10⁻⁷ độ. Đối chiếu cơ chế giữ bản gốc và đóng vòng của OpenVietGis 0c49d376, packages/spatial-workspace/src/vertices.ts, apps/frontend/src/desktop/vertices.test.ts và editing/AdvancedEditor.tsx.

Bảng đỉnh làm việc trên XY trong miền Web Mercator, mỗi trang tối đa 32 hàng. Việc sửa vòng kiểm giới hạn chi phí cục bộ, có thể từ chối hình quá lớn hoặc tiếp xúc đường biên. Mọi thay đổi hình học cần xác nhận trước khi xếp lô. Đọc lại mô phỏng không thay thế đối chiếu với PostGIS.

Đối chiếu T186–187 trên i7, 16/12/2026 (DEV). QGIS 3.44.16, QTest và Xvfb đã tạo điểm, đường, vùng qua cả hủy và nhận biểu mẫu, sửa XY và kiểm tra khép vòng, kể cả vòng trong ở phần 1 của MultiPolygon tại (1.25, 1.125). Trong môi trường PostGIS biệt lập, dịch vụ GIS Rust 277af6fb và phiên Framework mô phỏng đã đọc lại điểm, đường đúng ID và tên, từ chối bản sửa cũ với 409. Chromium hủy sửa vùng rồi lưu, một POST 201, F5 thấy bốn đỉnh và (108.439, 11.941). Chưa nghiệm thu phiên đăng nhập thật hoặc toàn bộ EDIT-02.

T188 · Test EDIT-02 dùng điểm giữa cạnh đầu, cạnh khép cuối, chèn, xóa, Esc, một lần hoàn tác rồi làm lại và lưu. So QGIS 3.44.16 QgsGeometry trên vùng WGS 84 tại (108.437, 11.947), dung sai 10⁻⁷ độ cho API và một pixel cho chuột. QTest kiểm biểu mẫu riêng, chưa đối chiếu chuột với Vertex Tool trên QGIS.

Trên i7 với trình duyệt Chromium và phiên Framework mô phỏng, API Rust 277af6fb và PostGIS riêng đã kiểm vùng bốn đỉnh, kéo đỉnh thứ năm trên cạnh cuối, hoàn tác, làm lại rồi nhập (108.437, 11.947). Hủy giữ nguyên hình. Lần xác nhận sau ghi đúng một POST 201, cố ý ngắt phản hồi trước trình duyệt, F5 và đối soát lại. Kết quả là một đối tượng, giữ ID và tên, năm đỉnh phân biệt, đỉnh cuối khép trùng đỉnh đầu. QGIS Desktop 3.44.16 qua QgsGeometry cũng chèn, di chuyển, xóa đỉnh khép đúng thứ tự.

T188 · Đối chiếu chuột với Vertex Tool trên i7 ngày 17/12/2026, QGIS Desktop 3.44.3 chạy offscreen trong hồ sơ tạm, OVF_DISPOSABLE_QGIS=1. scripts/check-gis-capture-desktop.py dùng vùng WGS 84 của EDIT-02 trên khung EPSG:3857 và tắt bắt dính. QGIS thao tác nhấp-nhấp: nhấp tâm cạnh khép, rê rồi Esc thì giữ nguyên 5 tọa độ và không thêm bước hoàn tác. Nhấp tâm cạnh khép rồi nhấp tại (108.437, 11.947) chèn đỉnh thứ năm trước điểm khép, điểm khép trùng điểm đầu, đúng một bước hoàn tác, lệch 1,2·10⁻⁵ độ, dưới 1 px (3,2·10⁻⁵ độ). Nhấp hai lần tại tâm cạnh đầu chèn ngay sau đỉnh 0. Framework khác cách thao tác: nhấp là chèn tại tâm cạnh, kéo để chọn vị trí. Thứ tự đỉnh, điểm khép, một bước hoàn tác và Esc khớp QGIS. Cùng lần chạy, phần tạo điểm, đường, vùng và sửa XY cũng đạt trên 3.44.3. Chưa so trên QGIS 3.44.16.

Phím Ctrl+. · QGIS 3.44.3 gán Ctrl+. cho mActionAddFeature, bản cũ 0c49d376 gán Ctrl+. cho lệnh EDIT trong apps/frontend/src/hotkeys.ts. Framework chưa có phím mặc định cho edit.add và shortcuts.ts còn chặn dấu câu. Phần này cần task riêng cho shortcuts.ts, ngoài các tệp của cụm EDIT.
