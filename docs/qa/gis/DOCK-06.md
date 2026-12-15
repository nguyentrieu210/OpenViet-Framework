# DOCK-06 · Thao tác trên dòng lớp

Result: DEV

Đối chiếu apps/frontend/src/QgisWorkspace.tsx tại 0c49d376 với ProjectLayers.tsx tại c7cdd82. Dòng cũ có chọn, nhãn, bút, khóa và menu. Trong bản Framework trước, các nút này không xuất hiện bên cạnh số đối tượng. Chạy Chromium với lớp vùng tên 1, nguồn thủ công, 0 đối tượng và lớp tham chiếu chỉ đọc.

Kiểm tra bút vẽ, bỏ nét vẽ có xác nhận, khóa sau F5, nhãn, tên riêng và F7 trên tên lớp. Ctrl, Shift và Shift+F10 chọn đúng tập. Alt trên ô hiển thị cô lập rồi khôi phục. Nhấp giữa bản đồ bỏ qua lớp tắt chọn và chọn được vùng khi bật lại. F2 chỉ đổi tên hiển thị trên cây và chú giải của tài khoản trên thiết bị này. Nút chọn ảnh hưởng đến bắt đối tượng trên bản đồ 2D, bảng vẫn chọn được. Khóa cá nhân không thay đổi quyền trên máy chủ.

T158 · Chromium, dữ liệu giả lập. Ở 125%, tâm Việt Nam trùng một điểm nằm trên vùng. Đổi quyền chọn của từng lớp, bật lại khi vùng đã được chọn và kiểm tra số chọn ở cả hai lớp. Ctrl thêm vùng, Alt bỏ vùng. Tắt chọn cả hai rồi nhấp trái để bỏ lựa chọn. Ca khác bấm vào lòng rỗng của vùng với điểm ở bán cầu khuất. Chỉ chọn trên hình đã nạp, không thay đổi quyền đọc máy chủ.

Còn cần đối chiếu các chỉ báo người biên tập, công việc và phân loại khi có dữ liệu thật.

T159 · scripts/check-gis-desktop.py dùng QTest nhấp hai dòng cùng tên, dòng thứ hai với Ctrl. So sánh tập ID của selectedLayers với hai ID ban đầu để tránh đếm nhầm theo tên. Chỉ đo thao tác trên cây. Địa cầu dùng ca riêng trên Chromium.

Mốc be142eca398d048683a65ca708b04f83993db7cd, QGIS Desktop 3.44.16 trên Xvfb. Hai lớp cùng tên trong nhóm sâu ba cấp, một lớp bị ẩn. Ctrl chọn được hai ID khác nhau, khớp tập ID đầu vào. Nút khóa chọn từng lớp trên Địa cầu là kiểm tra riêng của Framework.
