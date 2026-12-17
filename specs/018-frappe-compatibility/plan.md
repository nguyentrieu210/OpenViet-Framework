# Kiểm tra SPEC 018

Bổ sung ca thử cho hai nhánh đã có trong mã. Không đổi định dạng nhập Frappe hay quy tắc quyền hiện hành.

Verification: bash scripts/verify-platform.sh 018

Ca PostgreSQL cần DATABASE_URL tới cơ sở thử biệt lập với vai trò NOBYPASSRLS, không trỏ tới cơ sở dùng thật. CI chạy cùng các ca bằng `cargo test -p ovf-engine -- --ignored`.
