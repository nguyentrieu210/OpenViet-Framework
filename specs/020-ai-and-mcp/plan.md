# Kiểm tra SPEC 020

Sửa list_doctypes để không trả danh sách thiếu khi đọc DocType tùy biến lỗi, rồi bổ sung ca MCP cho công cụ và ranh giới bảo mật. Mọi lệnh vẫn đi qua DocumentService với Principal của người gọi.

Verification: bash scripts/verify-platform.sh 020

Tên ca mới trong crates/server/src/main.rs phải chứa mcp để lệnh kiểm chọn được.
