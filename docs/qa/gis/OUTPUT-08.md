# OUTPUT-08 · Trao đổi hệ tọa độ và dự án

Result: DEV

Xuất, đọc lại QGS/QGZ cấu hình, chặn nhầm dự án, phiên bản cũ, macro và quyền xuất bị thu hồi. Không mở dữ liệu ngoài. QGIS nhận lớp trống, không đồng bộ chỉnh sửa hai chiều qua plugin.

Chạy `node scripts/verify-gis.mjs` với OVF_QGIS_STYLE_DIR là thư mục dev trống trên i7. Dữ liệu tổng hợp. Đối chiếu độc lập với QGIS trước khi nghiệm thu.

Đặt OVF_QGIS_RETURN_DIR trỏ đến thư mục chứa returned.qgs và returned.qgz do QGIS 3.44.16 ghi sau khi đổi hệ dự án mẫu từ EPSG:5899 sang EPSG:9210. Kiểm tra cả hai tệp có đúng hai lớp và nhận đúng hệ mới trước khi áp dụng.
