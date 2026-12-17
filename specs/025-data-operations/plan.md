# Kiểm tra SPEC 025

Bổ sung ca thử cho tải xuống dự phòng, điều tiết theo Retry-After và việc xóa thao tác dữ liệu chỉ bỏ staging và kết quả. Không đổi hạn mức hay thời gian lưu.

Verification: bash scripts/verify-platform.sh 025

Làm T001 trước vì lệnh kiểm cần tệp packages/workbench/tests/large-transfer.test.mjs. Tên ca PostgreSQL mới phải chứa remove. Ca PostgreSQL cần DATABASE_URL tới cơ sở thử biệt lập với vai trò NOBYPASSRLS, không trỏ tới cơ sở dùng thật. CI chạy cùng các ca bằng `cargo test -p ovf-engine -- --ignored`.
