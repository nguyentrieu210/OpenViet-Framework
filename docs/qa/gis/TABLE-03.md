# TABLE-03 · Bảng thuộc tính

Result: DEV

Đối chiếu query-selection.ts. Chọn kết quả cả truy vấn với giới hạn 5.000 ID. Tập rỗng, cộng, trừ, giao, đảo toàn lớp, ranh giới WGS 84, ngắt đọc giữa chừng và trùng FID. Chưa có đủ đối chiếu biểu thức tùy ý và vùng đa giác vẽ tay.

Bảng truy vấn nhận tối đa 6 điều kiện, kết hợp AND hoặc OR, phủ định từng dòng. Thân yêu cầu theo AST {op, conditions} và {op: not, condition} của query-filters 0c49d376 và queries/domain.rs. Lọc vị trí thêm đa giác WGS 84 từ 3 đến 256 đỉnh, tự khép, từ chối tự cắt. Ca Chromium kiểm thân yêu cầu, giao với tập rỗng, thêm rồi trừ. Còn thiếu: chọn theo biểu thức văn bản tự do, vẽ đa giác trên bản đồ cho truy vấn, phím giao khi chọn bằng hình trên bản đồ. Chưa chạy với API và PostGIS thật.
