# SPEC 019

- [ ] T001 FR-001 FR-002 Thêm ca giới hạn sandbox: mô-đun cần bộ nhớ vượt memory_limit_bytes không chạy và không trả kết quả; đầu vào JSON trên 64 KiB trả PayloadTooLarge trước khi gọi guest; guest trả độ dài đầu ra trên 64 KiB bị từ chối; manifest có capability lạ như "network" không đọc được nên không đăng ký được `crates/plugins/src/lib.rs` | check: bash scripts/verify-platform.sh 019
- [ ] T002 FR-003 Thêm ca âm cho gói đã ký có document_hooks trỏ tới app khác hoặc DocType không khai báo trong gói: verify_package từ chối với lỗi "own declared DocTypes"; cùng gói trỏ đúng DocType của mình qua được bước này `crates/engine/tests/marketplace_packages.rs` | check: bash scripts/verify-platform.sh 019
