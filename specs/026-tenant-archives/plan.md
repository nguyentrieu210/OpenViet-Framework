# Kiểm tra SPEC 026

Bổ sung ca thử cho các lỗi tải lên và kiểm tra lưu trữ tenant còn thiếu. Không đổi định dạng ovf-tenant-archive/3.

Verification: bash scripts/verify-platform.sh 026

Tên ca PostgreSQL mới phải chứa rejects để lệnh kiểm không chạy lại ca 50.000 dòng. Ca PostgreSQL cần DATABASE_URL tới cơ sở thử biệt lập với vai trò NOBYPASSRLS, không trỏ tới cơ sở dùng thật. CI chạy cùng các ca bằng `cargo test -p ovf-engine -- --ignored`.
