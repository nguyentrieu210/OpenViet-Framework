# SPEC 026

- [x] T001 FR-001 FR-002 Thêm ca chạy cả bộ nhớ và PostgreSQL cho tải lên lưu trữ: gửi lại cùng chỉ số với mô tả hoặc nội dung khác trả Conflict và giữ chunk đã lưu; chunk lấy từ lưu trữ của tenant khác bị từ chối khi tải lên hoặc kiểm tra; chunk ngoài danh mục của manifest bị từ chối; khóa chính trùng trong lưu trữ làm kiểm tra hoặc khôi phục thất bại mà không ghi dòng nào `crates/engine/tests/backup_archives.rs` | check: bash scripts/verify-platform.sh 026

Không lập task cho hai điểm khác của bản rà soát:
- Tải xuống dự phòng tới 64 MiB và thử lại chunk theo Retry-After dùng chung downloads.ts và transferRequest.ts với SPEC 025; SPEC 025 T001 kiểm các hàm này.
- Job backup.snapshot tạo lưu trữ bền đã có ca trong crates/engine/tests/job_authority.rs.
