# COLLAB-03 · Giữ không gian làm việc

Result: DEV

Giữ bản vẽ dở trong dự án GIS qua hai ứng dụng sandbox trong shell. Ca này dùng hai iframe giả lập giao thức, bộ spatial-tools.local chạy thêm gói thật. Xác minh thu hồi quyền trong bộ chung. Không gửi tài khoản hoặc lớp GIS sang iframe.

2026-12-17 · nhánh claude/029-collab trên nền f54fefb. Sau mỗi lần chuyển sang CAD hoặc 3D rồi quay về GIS, trang chỉ có một gốc Dockview (`.dv-dockview`) của Framework, không có Dockview lồng. Iframe có origin `null` nên không đọc được sessionStorage của cửa sổ chính.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
