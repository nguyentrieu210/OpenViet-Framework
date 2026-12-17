# PROC-10 · GIS desktop

Result: DEV

Kiểm tra khoảng rỗng vector, mốc UTC, tốc độ và múi hiển thị raster. Chưa có phép thử mesh, đám mây điểm hoặc xuất chuỗi raster.

Đối chiếu 0c49d376 và hợp đồng 277af6fb. Ca tại e2e/parity/PROC-10.mjs dùng dữ liệu tổng hợp trong vùng dev trên i7. Cần đối chiếu riêng với QGIS trước khi nghiệm thu.

Đợt proc-output trên f54fefb: ca trình duyệt cho lớp có trường thời điểm, khoảng tùy chọn ba ngày với ngày giữa rỗng, đổi múi hiển thị sang Asia/Ho_Chi_Minh rồi Xuất khung SVG. Tệp khung-UTC.zip có ba khung đặt tên theo UTC, kể cả khung rỗng. Chuỗi raster chưa có xuất khung. Chưa có mesh và đám mây điểm.
