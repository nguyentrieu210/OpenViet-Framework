# Kiểm tra lưu liên tiếp SPEC 114

Kiểm tra phiên bản đầu đang chờ ghi, phiên bản sau vẫn hiển thị, mở lại ngoại tuyến và gửi đúng nội dung cuối. Chạy lại ba ca đồng bộ sẵn có bằng dữ liệu mô phỏng.

Verification: bash scripts/verify-local-first-114.sh

Kiểm tra mở lại hồ sơ Chromium ở đúng URL GIS, với Service Worker thật và IndexedDB mã hóa. Fixture chỉ mô phỏng dự án, không thay cho PostGIS thử nghiệm.

Đối chiếu thêm bằng API GIS Rust và cơ sở PostGIS thử nghiệm tách biệt trên loopback. Không trỏ test đến máy chủ dùng thật.

Chạy ca này: tạo cơ sở bỏ đi trên 127.0.0.1 tên `ov114_<tên>` hoặc `openvietgis_test`, cài PostGIS và đặt chú thích cơ sở `ovg114-synthetic`; fixture từ chối cơ sở thiếu dấu này. Áp migration lõi và module của OpenVietGis bằng `ovg-migrate`, chạy `openvietgis-api-rust` với `OPENVIETGIS_ENVIRONMENT=test` trên loopback, dựng `apps/web/.verify-114` bằng lệnh Verification ở trên, rồi chạy `node scripts/fixture-local-first-114-postgis.mjs` với `OPENVIETGIS_E08_RUST_URL`, `OPENVIETGIS_TEST_DATABASE_URL` của vai trò chủ và `GIS114_PSQL` khi `psql` không có trong PATH.
