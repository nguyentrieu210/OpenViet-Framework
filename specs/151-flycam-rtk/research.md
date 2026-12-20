# Đo kiểm RTK

## Quy trình kiểm tra

Chuyến Helenenschacht công khai (OpenDroneMap/odm_data_helenenschacht, eece33e9), 176 ảnh gốc. Chạy trong Chromium, 8 luồng CPU, 8 GiB ngân sách, căn tự động GPS, dựng dày cạnh 3.200, DEM và Ortho ×1. Năm mốc chỉ được đọc trong chương trình đánh giá sau bình sai. Chuyến này được dùng để chọn tham số, chưa có kiểm định chéo trên chuyến khác.

1. Từ cùng danh sách điểm ảnh đã đánh dấu, giao hội tia với mô hình ống kính từng bản. Đo RMSE XY và Z theo tọa độ đo đạc. Chỉ đối chiếu với số Metashape công bố trên cùng bộ ảnh, chưa có phiên Metashape cài tại máy kiểm thử.
2. Gắn nhãn ảnh nguồn sau chọn đường nối. Đo tỷ số diện tích cục bộ mỗi khoảng 10 cm. Ghi cả mẫu hợp lệ, gập, nén dưới 0,5 và giãn trên 1,5. Không dùng độ phủ DSM thay alpha Ortho.
3. Dùng tools/flycam/bench_compare_ortho.py với --reference trỏ tới GeoTIFF trước sụt độ phủ. Tính vùng mất và vùng thêm riêng trên cùng lưới, báo cả khung mới. --targets tìm tâm ô bàn cờ in trên GeoTIFF thành phẩm, kiểm tra trực quan hai đỉnh nếu tương quan gần nhau. Kết quả này khác giao hội tia. So độ nét và bước nhảy màu trong cùng cửa sổ.
4. Bảo toàn ảnh có hiệu chuẩn thủ công. Chỉ dùng nghiệm tự động cho khối 8–256 ảnh RTK cố định đồng nhất, đã căn đủ. Loại nghiệm tăng RMS ảnh quá 3%, giảm giá trị mục tiêu bằng trọng số cố định theo trạm và Huber. Bề mặt dùng để chiếu là bản sao. Ở ngoài DSM, ước tính cao độ có bất định cao, cần đối chiếu trước khi đo.
