# Kế hoạch SPEC 028

1. Dùng Specify CLI trong checkout dev trên i7. Ghi phạm vi vào Git riêng từng checkout, tách hook trợ lý với pre-commit. Không dùng máy Windows. Hook không cấp quyền triển khai.
2. Dùng React, SVG và MapLibre chung. Phép chiếu ngược bốn góc quyết định vùng ảnh. Giữ tối đa hai mức ảnh cùng lúc. Test Chromium với ô ảnh giả có kiểm soát.
3. Dùng Dockview hiện có, cấu hình lớp theo dự án, giữ OIDC và PostGIS. Kiểm tra trình duyệt và API trên dữ liệu tổng hợp trong phòng thử tách biệt.
4. Bộ đọc tọa độ chỉ dùng cho hiển thị, tải phép chiếu khi cần. Rà mã cũ bằng git show, phân biệt bằng chứng tĩnh và hành vi. Đánh dấu thiếu bằng chứng thay vì tự mở rộng tính năng.

Verification: node scripts/verify-gis.mjs
