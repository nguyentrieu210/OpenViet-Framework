# DOCK-05 · Nhóm lớp nhiều cấp

Result: DEV

Theo layer-tree.ts của frontend 0c49d376 và ma trận legacy-qgis, kiểm tra với ba lớp giả lập trong Chromium. Chọn hai lớp bằng Ctrl, gộp vào ba cấp, ẩn một lớp và đo indeterminate trên từng ô nhóm cha. F2 đổi tên nhóm ngoài. Kéo đồng thời hai lớp sau lớp thứ ba, lưu rồi tải lại. Thứ tự Đích, Điểm khảo sát, Ranh giới và tổng số 2, 2, 1 được kiểm tra độc lập với hiển thị từng lớp.

Đây là kiểm tra hành vi đã có. Chưa thử hai tài khoản chỉnh cùng nhóm.

Đối chiếu PyQGIS 3.44.16-Solothurn tại 3f8a02e với QgsProject, ba lớp bộ nhớ và ba cấp nhóm. Thứ tự, số đối tượng trước khi lưu và trạng thái hiện, hiện, ẩn sau khi đọc lại QGZ khớp. Với AllowNodeChangeVisibility, CheckStateRole của cả ba nhóm là 2, trong khi isItemVisibilityCheckedRecursive và isItemVisibilityUncheckedRecursive đều sai. Web hiển thị ô chọn một phần theo FR-013. Chưa đối chiếu thao tác kéo chuột native. Không suy luận số lượng sau khi mở lại lớp bộ nhớ từ QGZ.

T151 Trong QGIS Desktop tạo hai lớp điểm cùng tên, mỗi lớp một đối tượng, ẩn lớp thứ hai ở nhóm cấp ba. Chọn theo chỉ số trên cây và đối chiếu ID của lớp hiện hành. Ca web dùng lớp điểm và lớp vùng cùng tên, kiểm thứ tự ID và trạng thái từng lớp sau lưu rồi F5.
