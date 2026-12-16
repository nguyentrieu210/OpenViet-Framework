# OUTPUT-03 · GIS desktop

Result: DEV

Lưới đơn vị độ hoặc mét trên khung Web Mercator. Thử hướng Bắc và hoàn tác. Chưa xác nhận lưới tọa độ địa phương.

Đối chiếu 0c49d376 và hợp đồng 277af6fb. Ca tại e2e/parity/OUTPUT-03.mjs dùng dữ liệu tổng hợp trong vùng dev trên i7. Cần đối chiếu riêng với QGIS trước khi nghiệm thu.

T145 đối chiếu cartography/layout-legend.test.ts ở 0c49d376. Ca mới lọc hai điểm còn một, kiểm màu, số trang atlas, nhãn vùng và thay đổi mức zoom ở khung chính. Chưa so mọi ký hiệu, họa tiết hoặc kiểu nét với QGIS. In chuẩn trên máy chủ vẫn dùng toàn lớp.

T147 kiểm đường thoi trên cả hai đối tượng và chú giải, họa tiết trên vùng và ô mẫu. Kiểu in theo lớp, không có hiệu ứng nhiệt hoặc gom cụm.

T162 · Ca chéo DOCK-07 và DOCK-09 kiểm hạng rỗng, tên riêng, thứ tự và số hình trước và sau giới hạn kết quả lên bản đồ, tiêu đề atlas và viền theo quy tắc. Không kiểm máy in vật lý.

### T165 · Nhãn trong từng khung in

Ca trong STYLE-04 dùng bản đồ theo atlas điểm và tỷ lệ 1/2.000.000. Đối chiếu nhãn riêng có ký tự đặc biệt, xoay 30° và đường dẫn ở tỷ lệ 1/15.000. Xác nhận bản in vật lý riêng.
