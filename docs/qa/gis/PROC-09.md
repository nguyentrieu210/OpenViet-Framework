# PROC-09 · Điểm khống chế

Result: DEV

Kiểm nắn affine, điểm suy biến, sai số, tính toàn vẹn ảnh. Kiểm chứng tiếp các phép phi tuyến và dữ liệu thực địa độc lập.

Đợt proc-output trên f54fefb: so phép nắn affine với GDAL 3.11.4 osgeo.gdal.GCPsToGeoTransform trên sáu điểm có một điểm lệch, rồi năm điểm sau khi loại điểm lệch. Hệ số, sai số dư từng điểm và RMS khớp dưới 1e-12 độ. Giá trị GDAL được ghim trong ca PROC-09. Chưa so đa thức bậc 2, 3, spline và ảnh thực địa.
