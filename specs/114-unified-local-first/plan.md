# Kiểm tra lưu liên tiếp SPEC 114

Kiểm tra phiên bản đầu đang chờ ghi, phiên bản sau vẫn hiển thị, mở lại ngoại tuyến và gửi đúng nội dung cuối. Chạy lại ba ca đồng bộ sẵn có bằng dữ liệu mô phỏng.

Verification: bash scripts/verify-local-first-114.sh

Kiểm tra mở lại hồ sơ Chromium ở đúng URL GIS, với Service Worker thật và IndexedDB mã hóa. Fixture chỉ mô phỏng dự án, không thay cho PostGIS thử nghiệm.

Đối chiếu thêm bằng API GIS Rust và cơ sở PostGIS thử nghiệm tách biệt trên loopback. Không trỏ test đến máy chủ dùng thật.
