# STYLE-05 · Kiểu lớp và biểu thức

Result: DEV

Chạy hợp đồng biểu thức 277af6fb, chặn mã lạ, giới hạn nguồn, độ sâu, biến hình học và kích thước kết quả. Đặt OVF_LEGACY_GIS tới kho GIS chứa commit này.

Chạy bằng `node scripts/verify-gis.mjs` trong vùng dev trên i7. Dữ liệu tổng hợp. Cần đối chiếu riêng với máy chủ và hồ sơ nghiệm thu.

### T165 · Dữ liệu nhãn

Đối chiếu cận 0, 12 và 24, khoảng trống và dải thứ chín, trường thiếu, tên Unicode, số 0, false, null, thông số bất hợp lệ, quyền và phiên bản nguồn. Kiểm tra kích thước JSONB có dấu và dấu phân cách trong chuỗi.
