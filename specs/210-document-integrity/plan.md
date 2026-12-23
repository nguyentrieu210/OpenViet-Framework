Verification: cargo test -p ovf-engine -- --include-ignored --test-threads=1

Lưu dữ liệu đã kiểm tra trong cùng câu lệnh chuyển trạng thái, sau khi khóa dòng và đối chiếu phiên bản. Hủy chứng từ giữ nguyên dữ liệu đã lưu. Hai kho dữ liệu dùng chung một hàm tính kỳ đánh số. Trường liên kết ở phần đầu và dòng chi tiết dùng chung một hàm kiểm tra phạm vi.

Chạy trên i7 với `DATABASE_URL` là cơ sở dữ liệu dùng một lần, vai trò `NOSUPERUSER NOBYPASSRLS`, và `OVF_TEST_ADMIN_DATABASE_URL` như CI. Không có migration.
