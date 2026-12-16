# STYLE-03 · Kiểu lớp và biểu thức

Result: DEV

Ưu tiên hai điều kiện trùng, đọc chú giải và so màu, diện tích điểm trên ảnh MapLibre sau khi tải lại. Thử bỏ các quy tắc.

Chạy bằng `node scripts/verify-gis.mjs` trong vùng dev trên i7. Dữ liệu tổng hợp. Cần đối chiếu riêng với máy chủ và hồ sơ nghiệm thu.

T145 kiểm màu quy tắc sau F5 và ghi chú khi kích thước lấy từ thuộc tính. Ký hiệu mẫu thể hiện quy tắc gốc. Không suy ra mọi đối tượng có cùng kích thước hay màu.

T147 đối chiếu danh mục symbology/symbols.ts ở 0c49d376. Thử lưu và khôi phục điểm thoi, lưới chéo, nét gạch chấm, khôi phục nét liền và SVG khi mất WebGL. Chưa so từng pixel của mọi hình với QGIS.

Kiểm cụm khác lớp, MultiPoint, ngưỡng zoom, trọng số, lưu và tải lại, phóng vào cụm, đổi sang bản đồ nhiệt và mất WebGL. Chỉ tính mẫu đã tải. Cần so ảnh thực riêng.

T162 · Ca OUTPUT-03 kiểm viền theo quy tắc ở cây, chú giải và hình vùng có họa tiết. Chưa so độ phủ mực khi in thật.
