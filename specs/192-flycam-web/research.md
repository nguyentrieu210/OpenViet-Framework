# Căn ảnh và ghép bình đồ trên trình duyệt

Nguồn [WebSfM 1.1.1](https://github.com/fdahle/websfm/tree/eaa6790b11825b3acd42c0f2a3e701af6da30b33) theo MIT. Đóng gói riêng cả thông báo bản quyền và giấy phép phụ thuộc. Dùng API run_* trên cùng origin để giữ giao diện Framework. Không dùng trang thứ hai. Quyền nhúng SAMEORIGIN chỉ cho tài nguyên lõi. Không bật lại bộ cài Windows cũ.

Kiểm thử bằng node e2e/flycam.websfm.mjs apps/web/dist THU_MUC_TRONG. Chromium tắt GPU, 8 ảnh GPS mô phỏng 800 × 600, lần đo đầu đạt 8 camera, 2.187 điểm chung, sai số chiếu lại trung bình 0,075 px trong 40,07 giây. Đã thử khôi phục sau căn ảnh, ZIP WebP, S3 mô phỏng. Khi dừng trước bình sai phải tính lại từ ảnh đầu vào. Có thể cần chia chuyến với DSM dạng khối. Chế độ GPS toàn phần tạo DSM. Chọn luồng từng bước khi cần DTM hoặc chỉnh thủ công.

Đo đối chứng bằng cùng bộ ảnh, CRS, độ phân giải và mốc kiểm độc lập. Ghi sai số XY/Z, độ lệch hàng cây, độ chênh màu ở đường nối, tỷ lệ phủ, thời gian và RAM. Chưa có lượt chạy Metashape cùng đầu vào. Không dùng số từ docs/BENCHMARKS.md của upstream thay cho số đo của Framework.
