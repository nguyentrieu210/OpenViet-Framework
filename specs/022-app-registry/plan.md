# Kiểm tra SPEC 022

Thêm ca chạy ovf-cli thật cho nạp module và mã thoát của app plan. Thêm trigger giữ lịch sử schema bất biến như document_audit và site_content_history; migration chỉ tạo hàm và trigger, không sửa dữ liệu.

Verification: bash scripts/verify-platform.sh 022

Làm T001 trước vì lệnh kiểm cần tệp crates/engine/tests/app_plan_cli.rs. Tên ca PostgreSQL mới phải chứa immutable. Ca PostgreSQL cần DATABASE_URL tới cơ sở thử biệt lập với vai trò NOBYPASSRLS, không trỏ tới cơ sở dùng thật. CI chạy cùng các ca bằng `cargo test -p ovf-engine -- --ignored`.
