# OUTPUT-06 · Trao đổi hệ tọa độ và dự án

Result: DEV

So 24 hệ hiển thị, 25 hệ trao đổi, kiểm ngoài múi, tách hệ đọc với hệ dự án và tọa độ DXF mét. Tệp coords.json chứa 72 phép đổi tọa độ để so PROJ.

Chạy `node scripts/verify-gis.mjs` với OVF_QGIS_STYLE_DIR là thư mục dev trống trên i7. Dữ liệu tổng hợp. Đối chiếu độc lập với QGIS trước khi nghiệm thu.

Đã đối chiếu 72 phép chiếu mẫu trên 24 hệ với PROJ cùng phép biến đổi, sai khác số học dưới 0,02 m. QGIS 3.44.16 mở GeoPackage EPSG:9210 với hai vùng mẫu, kiểm tra đỉnh đối chứng tại 106°Đ và 10°B. Đây là đối chiếu tính toán trên dữ liệu tổng hợp, chưa đánh giá độ chính xác địa chính ngoài thực địa.
