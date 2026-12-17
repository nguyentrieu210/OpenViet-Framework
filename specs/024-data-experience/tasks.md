# SPEC 024

- [x] T001 FR-002 Thêm ca cho giới hạn phân tích tệp nhập đồng bộ: CSV đúng 5.000 dòng dữ liệu qua, 5.001 dòng bị từ chối; 100 cột qua, 101 cột bị từ chối; ô trên 64 KiB bị từ chối; XLSX có thành phần giải nén vượt 32 MiB (tạo bằng zip trong test) bị từ chối trước khi đọc trang tính; XLSX vượt 5.000 dòng hoặc 100 cột bị từ chối `crates/server/src/import_files.rs` | check: bash scripts/verify-platform.sh 024
- [x] T002 FR-001 Thêm ca cho kho bộ nhớ: báo cáo toàn bộ vượt MAX_REPORT_RECORDS hoặc MAX_REPORT_BYTES trả BadRequest rõ ràng, không trả tổng một phần; chọn fixture nhỏ nhất vượt giới hạn `crates/engine/tests/data_experience.rs` | check: bash scripts/verify-platform.sh 024
