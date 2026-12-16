# Kế hoạch 099
Dùng module Rust WASM riêng, chỉ tải khi chạy. Lập chỉ mục R-tree, gom các vùng có thể giao theo thành phần liên thông. Cắt theo mặt nạ đã hợp. Không cắt qua biên ô nhân tạo. Duyệt từng trang 500, chia nhỏ thông điệp. Chỉ xuất hình học, không sao chép thuộc tính. Dừng và giải phóng worker khi lỗi. Kiểm lại SPEC 091 và đóng gói sản phẩm, xác minh bằng dữ liệu giả. Merge vào nhánh đang phát hành và chuyển bản web có thể khôi phục theo yêu cầu ngày 16/12/2026.
Verification: node scripts/verify-overlay.mjs
