# Giao dịch
Rust WASM gộp thao tác. IndexedDB so sánh mã phiên bản lô trong giao dịch đọc ghi. Đóng băng trước POST, kiểm tra lịch sử nếu mất phản hồi. Dùng một đường lưu qua IndexedDB. Không tự chuyển sang gửi trực tiếp nếu kho gặp lỗi. Không lưu cookie hoặc toàn bộ lớp. Không áp dụng cho nhập tệp, bảng hàng loạt và raster.
Verification: node scripts/verify-delta.mjs
