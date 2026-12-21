Verification: node e2e/perf.mjs

Đo chi phí khởi tạo trên 30.000 vùng và 13.000 vùng × 40 mặt nạ. Đối chiếu kết quả tuần tự, bao gồm trường hợp rỗng. Kiểm tra build và giữ nguyên FLY-204.

Kết quả Chromium i7-14700T, 8 vCPU, 13.000 hình × 40 vùng cắt. 6.500 hình kết quả cùng thứ tự và cùng nội dung khi đối chiếu toàn bộ tệp. Lần đo đầu, thời gian có thuộc tính giảm từ 1.187 xuống 579 ms và không thuộc tính từ 964 xuống 572 ms. Phép đo gồm chuyển dữ liệu vào worker và nhận Blob. Không bao gồm truy vấn mạng hay ghi PostGIS.
