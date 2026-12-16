# Kế hoạch 100
Mở rộng WASM 099 bằng chỉ số nguồn và truy vấn R-tree. Worker ghép trường. Sử dụng API dự án hiện hữu tạo lớp thủ công và ghi changeset 4326. Mỗi lô có giao dịch riêng. Giữ biên nhận và dấu vân tay theo phiên, không gửi thay đổi vào lớp gốc. Thử với dữ liệu giả, kiểm tra hợp đồng PostGIS và triển khai bản web trên nhánh đang phục vụ theo phê duyệt ngày 16/12/2026.
Verification: node scripts/verify-overlay-fields.mjs
