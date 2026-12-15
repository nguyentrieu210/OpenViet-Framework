# DOCK-10 · Gỡ lớp và vòng đời nguồn

Result: DEV

FR-018, T020, T113. Bản df4b04f chỉ có ẩn lớp hoặc đưa ra khỏi nhóm. Tách các tham chiếu bản đồ đã lưu khỏi danh mục nguồn. Menu chuột phải cho một hoặc nhiều lớp, có xác nhận tên và tác động. Gỡ thay đổi bản nháp. Lưu bản đồ tạo một phiên bản với danh sách tham chiếu còn lại. Có thể thêm lại từ Trình duyệt → PostGIS hoặc khôi phục cấu hình từ lịch sử. Khi thêm lại từ nguồn, dùng cấu hình lớp mặc định thay vì khôi phục toàn bộ kiểu cũ.

Chromium 1440 × 900 với e2e/parity/DOCK-10.mjs. Hủy giữ hai lớp và trạng thái sạch. Gỡ lớp điểm còn đúng lớp vùng. Lệnh hiện tất cả bị vô hiệu khi lớp vùng đã bật. Làm mất phản hồi lúc lưu và đối chiếu biên nhận. F5, thêm lại điểm, lưu rồi F5. Đếm đúng hai PUT tới map, không có yêu cầu ghi vào lớp hay nguồn, giữ toàn bộ đối tượng. Mô phỏng vai trò đọc, xung đột phiên bản, thu hồi khi lưu và gỡ hai lớp cùng lúc.

Kiểm tra riêng với API Rust 277af6fb và PostGIS cô lập trên i7. Đã tạo lớp Ranh thửa có một vùng, gỡ và lưu bản đồ rỗng, F5, thêm lại từ nguồn PostGIS, lưu, F5 rồi đếm một lớp và một đối tượng trong khung so sánh. Chạy lại kiểm tra phím Home, End của menu nhiều lớp sau khi sửa vị trí lệnh mới.

Đối chiếu PyQGIS 3.44.16-Solothurn, QgsProject.removeMapLayer với GeoPackage hai điểm. Số lớp 1 → 0 → 0 sau khi mở lại QGZ → 1 sau khi nạp lại nguồn. Hai ID, WKT và tên trùng ban đầu. Đây là phép thử API QGIS, chưa đo tương tác cửa sổ native.

Còn mở. CatalogManager.tsx tại 0c49d376 có retireSpatialLayer tách khỏi thao tác trên bản đồ. Luồng hiện tại chỉ sửa cấu hình bản đồ. Chưa mở lệnh ngừng sử dụng lớp hay nguồn trong danh mục, chưa hỗ trợ xóa vật lý. Cần kiểm tra quyền quản trị, tham chiếu còn hiệu lực và hai phiên đồng thời ở máy chủ trước khi mở các thao tác đó. Không dùng dữ liệu production làm mẫu.
