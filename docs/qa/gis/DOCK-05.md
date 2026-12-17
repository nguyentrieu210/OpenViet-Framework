# DOCK-05 · Nhóm lớp nhiều cấp

Result: DEV

Theo layer-tree.ts của frontend 0c49d376 và ma trận legacy-qgis, kiểm tra với ba lớp giả lập trong Chromium. Chọn hai lớp bằng Ctrl, gộp vào ba cấp, ẩn một lớp và đo indeterminate trên từng ô nhóm cha. F2 đổi tên nhóm ngoài. Kéo đồng thời hai lớp sau lớp thứ ba, lưu rồi tải lại. Thứ tự Đích, Điểm khảo sát, Ranh giới và tổng số 2, 2, 1 được kiểm tra độc lập với hiển thị từng lớp.

Đây là kiểm tra hành vi đã có. Chưa thử hai tài khoản chỉnh cùng nhóm.

Đối chiếu PyQGIS 3.44.16-Solothurn tại 3f8a02e với QgsProject, ba lớp bộ nhớ và ba cấp nhóm. Thứ tự, số đối tượng trước khi lưu và trạng thái hiện, hiện, ẩn sau khi đọc lại QGZ khớp. Với AllowNodeChangeVisibility, CheckStateRole của cả ba nhóm là 2, trong khi isItemVisibilityCheckedRecursive và isItemVisibilityUncheckedRecursive đều sai. Web hiển thị ô chọn một phần theo FR-013. Chưa đối chiếu thao tác kéo chuột native. Không suy luận số lượng sau khi mở lại lớp bộ nhớ từ QGZ.

T151 Trong QGIS Desktop tạo hai lớp điểm cùng tên, mỗi lớp một đối tượng, ẩn lớp thứ hai ở nhóm cấp ba. Chọn theo chỉ số trên cây và đối chiếu ID của lớp hiện hành. Ca web dùng lớp điểm và lớp vùng cùng tên, kiểm thứ tự ID và trạng thái từng lớp sau lưu rồi F5.

Lệnh UP, DOWN · LiveApp.tsx và CoreMapTools.tsx ở 0c49d376 có UP, DOWN đưa lớp đang chọn lên hoặc xuống. Trên main f54fefb, Ctrl+K chưa nhận hai bí danh này. Bản sửa đăng ký layer.up, layer.down cùng thao tác với nút Đưa lớp lên, xuống trong cấu hình bản đồ. Chỉ đổi bản nháp, không ghi máy chủ. Ca thứ ba của e2e/parity/DOCK-05.mjs chạy trên Chromium với dữ liệu giả lập: lớp đầu không có lệnh UP, chọn Ranh giới, UP đảo thứ tự, DOWN trả lại, lớp vẫn hiện và vẫn là lớp đang chọn, số ghi GIS bằng 0.

QGIS Desktop 3.44.3-Solothurn trên i7, hồ sơ tạm, QT_QPA_PLATFORM=offscreen vì máy không có Xvfb, scripts/check-gis-desktop.py thoát 0. Hai lớp cùng tên trong nhóm ba cấp giữ thứ tự cây khi bật thứ tự vẽ riêng. Ctrl chọn đúng hai ID khác nhau. Cột Layers 294 px qua 21 lần đo, lệch 0 px. Chưa đo kéo chuột native.
