# COLLAB-01 · Cảnh 3D

Result: DEV

Hai bản đồ dùng camera tâm WGS 84, độ phân giải Mercator và đối tượng theo cặp mã lớp, mã đối tượng. Dựng địa hình hiển thị bằng băng raster 8 bit do chủ dự án xác nhận là cao độ theo mét. Kiểm tra đổi góc, quay lại, ẩn lớp, đọc ô trong phiên. Chưa đối chiếu đường nhìn qua núi hoặc khoảng cách với điểm đo ngoài thực địa.

2026-12-17 · nhánh claude/029-collab trên nền f54fefb, i7, Chromium headless của Playwright, dữ liệu giả lập. Ca thử kiểm thêm chiều 2D → 3D: kéo bản đồ chính bằng phím mũi tên khi cảnh 3D bật Theo bản đồ, sau đó Áp góc sang 2D vẫn giữ tâm mới (lệch dưới 0,5 m theo `data-center`). Góc ban đầu trả cả tâm lẫn độ nghiêng về lúc mở cảnh. Đã chạy thử ngược: bỏ Theo bản đồ thì phép kiểm báo lỗi. Ảnh nền 3D tải bằng yêu cầu loại image dưới CSP `connect-src 'self'`. Chưa kiểm: tô màu ở 3D khi chọn đối tượng ở 2D, đối tượng bị địa hình che khuất, đường nhìn.

Chạy qua `node scripts/verify-gis.mjs` trong vùng thử riêng trên i7.
