# Kiểm tra SPEC 006

Thử phân quyền trò chuyện nhóm trên PostgreSQL, đưa test bộ nhớ trợ lý vào CI, thử khôi phục bố cục lỗi và hoàn thiện dịch vụ phiên GIS cùng nguồn. Ca GIS chạy với API GIS Rust và PostGIS thử tách biệt trên loopback.

Verification: bash scripts/verify-fw-core.sh

Lệnh chạy đúng phép kiểm của các tệp đã stage: test Rust của crate bị đổi, test PostgreSQL thật qua `DATABASE_URL` của vai trò NOSUPERUSER NOBYPASSRLS (bắt buộc khi đổi crate engine), test node và Playwright. Trên i7 dùng PostgreSQL thử ở cổng 55432 và dữ liệu tổng hợp, không trỏ tới máy chủ dùng thật.
