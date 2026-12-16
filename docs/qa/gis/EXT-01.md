# EXT-01 · Khôi phục lớp vector

Result: DEV

Kiểm sai SHA, thay tổ chức, mất quyền, đối chiếu dự án nguồn và đích bằng dữ liệu giả. Chỉ hỗ trợ vector đơn EPSG:4326. Chưa hỗ trợ rollback đa lớp khi server mất kết nối sau ghi. Không sao chép quyền.

Chạy bằng `node scripts/verify-gis.mjs` trên i7.
