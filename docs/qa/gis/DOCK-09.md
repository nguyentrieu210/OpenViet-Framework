# DOCK-09 · Thứ tự vẽ và camera khung phụ

Result: DEV

Đối chiếu secondary-map-plan.ts ở 0c49d376. Tại ccefede khung so sánh nhận thẳng danh sách lớp đang bật trên khung chính và chỉ có một công tắc theo toàn bộ camera. Giữ giới hạn 100 lớp, 5.000 đối tượng, 200.000 đỉnh. Lớp ẩn chưa tải dùng API đọc theo quyền khi cần, không mở nó trên bản chính.

Chromium, dịch vụ giả lập, 1440 × 900. Đảo lớp vùng và lớp điểm, F5 và kiểm tra cây giữ nguyên thứ tự. Hai lớp điểm trùng nhau trên MapLibre với hai màu riêng, đo trực tiếp trên ảnh kết xuất. Lớp được đưa lên trên phải có hơn 40 pixel đúng màu trong từng khung, trong khi khung kia vẫn giữ màu cũ. Đã tái hiện khung phụ 455 px trống ở độ phân giải 1,014 do lấy tỷ lệ bản chính. Khi chưa có góc nhìn riêng, tự khớp khung với dữ liệu. Kiểm tra lại ở 6,456 thấy đủ hai điểm và vùng.

Theo riêng góc xoay 15°, giữ góc nghiêng phụ 5°, liên kết tâm với sai số dưới 0,001 đơn vị chiếu, thêm tỷ lệ rồi độ nghiêng, cuối cùng ngắt liên kết. Kiểm toán hàm ghép camera bằng 16 tổ hợp. Chỉ đồng bộ từ bản chính sang bản so sánh.

PyQGIS 3.44.16-Solothurn, cây Điểm khảo sát rồi Ranh giới. Sau setCustomLayerOrder, thứ tự vẽ Ranh giới rồi Điểm khảo sát, giữ sau khi đọc QGZ. Bản web lưu thứ tự riêng theo tài khoản trên trình duyệt. Chưa kiểm thao tác nhiều cửa sổ QGIS native. Chưa đo thời gian khung hình với dữ liệu chạm giới hạn.

Bộ thử Rust/PostGIS biệt lập 277af6fb. Chọn hai lớp khác nhau giữa hai khung, bật theo góc xoay rồi quay bản đồ chính bằng phím ]. Góc hiển thị trên khung phụ bằng góc chính.

T158 · Địa cầu. Đo RGB tâm canvas trên hai lớp điểm chồng, kiểm tra cả trước và sau khi đảo thứ tự trong khi lớp dưới đang được chọn. Bấm lại phải chọn lớp vẽ trên. Ghi tâm sau kéo, mức phóng 1,25 và trạng thái dừng xoay, trở lại bản đồ phẳng đã xoay 15° rồi mở Địa cầu và so ba giá trị. Lưới dùng chung ở hai chế độ. Camera chỉ giữ trong vòng đời khung bản đồ dự án.

T162 · Ca OUTPUT-03 thay thứ tự vẽ, giữ thứ tự cây, chuyển riêng thứ tự chú giải và in bằng tên cá nhân. check-gis-desktop.py so thứ tự của hai lớp bộ nhớ trùng tên khi chuyển cờ thứ tự tùy chỉnh.
