# OpenViet 3D — streaming theo camera
- FR-001 Giữ toàn bộ điểm trong nguồn. Cảnh tổng quan có giới hạn, phóng gần phải lấy thêm điểm gốc thuộc vùng nhìn, không phóng to mẫu cũ. Hủy yêu cầu cũ, giới hạn RAM, giải phóng khi gỡ.
- FR-002 LAS, PLY nhị phân và LAZ chia khối được đọc theo phần. LAZ giải nén từng khối bằng WASM. Từ chối chỉ mục không hợp lệ, tránh tải toàn tệp.
- FR-003 3D Tiles GLB cục bộ dùng sai số màn hình, khối bao, biến đổi và phân cấp ADD/REPLACE. Hỗ trợ tập lưới vượt 128 MiB và giới hạn tải đồng thời.
- FR-004 Đồng bộ Cloud riêng tư phát hiện hai nhánh thay đổi. Hợp nhất các thay đổi độc lập, giữ các bản xung đột, không tự ghi đè hoặc xóa dữ liệu người khác.
- SC-001 Benchmark tệp khảo sát UAV thực 1–4 GB bằng Chromium, đo tải, xoay, zoom chi tiết, bộ nhớ và đọc lại. Tách kiểm tra giả lập khỏi dữ liệu khảo sát. Giữ các phép đo và GIS của SPEC 119.
