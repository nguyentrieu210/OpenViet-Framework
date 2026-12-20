# Kế hoạch kiểm chứng
Giữ riêng các thay đổi hình học chưa kiểm chứng bằng mốc. So cùng lưới với SPEC 124, lưu lựa chọn theo dự án, không khôi phục ô khác thuật toán. Kiểm thủ công trên trình duyệt sau bài kiểm thử tự động.
Verification: node scripts/verify-flycam-perf.mjs

## Thực hiện và phục hồi

1. FLY-136 và FLY-137 dùng chung mô hình Brown theo cạnh dài. Bật riêng tại Nâng cao. Không chồng tham số lên hiệu chuẩn tay. Cố định hai camera và kiểm tra trên 10% đường điểm giữ lại ở bước bổ sung. Chúng đã tham gia SfM ban đầu. Kiểm tra tuyệt đối dùng riêng 5 mốc không đưa vào bình sai.
2. FLY-138 và FLY-139 giảm ảnh hưởng mẫu chiều cao ngoại lai khi cộng điểm từ các cặp. Chiếu bằng bản sao DSM. Dùng bản đồ độ sâu, phạt góc nhìn gây co giãn mạnh, giới hạn độ dốc theo vùng và chặn bước nhảy giữa các vùng. Không chỉnh cao độ xuất. Khi không có tia nhìn tốt vẫn giữ quy tắc lấp từ ảnh xếp hạng cao nhất.
3. FLY-140 đến FLY-142 đo màu trên ảnh thu nhỏ. Bù RGB tối đa 5 mức, giảm trộn vùng bất đồng. Graph Cut dùng các bước mở rộng nhãn trên lưới 24 × 24 ô, dịch 12 ô ở lượt hai, tính cả chi phí láng giềng ngoài biên. Không khẳng định cực tiểu toàn cảnh.
4. FLY-143 đến FLY-146 chiếu tọa độ lên ảnh thu nhỏ, nội suy màu và trích gradient bằng WebGPU số nguyên hoặc CPU cùng phép tính. Một luồng GPU và các luồng CPU lấy cặp kế tiếp khi rảnh, hợp nhất theo thứ tự cặp. Khi băng kết quả vượt 10% ngân sách, kiểm tra hạn mức OPFS, lưu tạm từng băng hoàn tất và đọc lại theo khối 8 MiB, dọn sau khi kết thúc hoặc hủy. Không thay bản tự lưu IndexedDB. Xuất PNG và TIFF vẫn dùng ảnh đầy đủ.
5. FLY-147 đến FLY-149 hiện thời gian ước tính và ngân sách, báo cáo dùng bộ đệm GPU, lớp độ phủ và chênh màu. Đo 3–512 đỉnh, chọn Ảnh nguồn, ghép trong vùng và hoàn tác. Kiểm tra giữ lại DEM. Lớp sai khác màu không thay thế độ chính xác khảo sát.
6. FLY-150 chạy công cụ bench_compare_ortho.py trên cùng hệ tọa độ và các cửa sổ cùng đo được. So riêng hai sơ đồ vết nối. Không suy ra chất lượng ảnh thương mại từ RMSE mốc.
