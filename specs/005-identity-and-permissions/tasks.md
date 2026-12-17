# SPEC 005 tasks
- [x] T001 FR-001 Thử quản trị viên đang đăng nhập không thể tự đình chỉ, bỏ vai trò admin hoặc chuyển sang website qua upsert danh bạ; dòng danh bạ và lịch sử bảo mật giữ nguyên, quản trị viên khác vẫn sửa được thành viên đó `crates/engine/src/platform_tests.rs` `specs/005-identity-and-permissions/tasks.md` | check: cargo test -p ovf-engine --lib platform_tests
