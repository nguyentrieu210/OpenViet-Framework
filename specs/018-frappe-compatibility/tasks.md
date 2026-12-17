# SPEC 018

- [x] T001 FR-001 FR-002 Thêm ca cho hai nhánh chưa kiểm trong hàm exercise (chạy cả bộ nhớ và PostgreSQL): nhập có permission plan, xóa DocType đó khi chưa có bản ghi, nhập lại thì trả Conflict vì quy tắc vai trò cũ còn, không tạo DocType, lịch sử hay quy tắc mới; bản xem trước có 33 hồ sơ vai trò có tên báo xung đột DocPerm và dry_run_valid=false `crates/engine/tests/frappe_permissions.rs` | check: bash scripts/verify-platform.sh 018
