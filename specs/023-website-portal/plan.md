# Kiểm tra SPEC 023

Bổ sung ca thử cho lọc liên kết ứng dụng theo vai trò, phạm vi báo cáo của dashboard, giới hạn bố cục và giới hạn tốc độ biểu mẫu công khai. Không đổi nội dung đã xuất bản hay giới hạn hiện có.

Verification: bash scripts/verify-platform.sh 023

Ca PostgreSQL cần DATABASE_URL tới cơ sở thử biệt lập với vai trò NOBYPASSRLS, không trỏ tới cơ sở dùng thật. CI chạy cùng các ca bằng `cargo test -p ovf-engine -- --ignored`.
