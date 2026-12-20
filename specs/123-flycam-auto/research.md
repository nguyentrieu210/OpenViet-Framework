# Đo Flycam web trên Helenenschacht

Chromium, CPU 8 luồng logic, RAM trình duyệt báo 16 GiB, tắt GPU, lượt cuối bật tự lưu. Đọc 176 JPEG từ thư mục, chọn đầu ra GPS và giữ nguyên cấu hình chất lượng. Đo từ lúc bấm Chạy tự động đến khi hết bận. Đỉnh RSS là số lớn nhất của một renderer, không cộng trình duyệt và hệ điều hành. Ngân sách RAM dùng để chọn mức xử lý, không phải giới hạn cứng.

## Kiểm tra tọa độ

Trong một lượt Căn ảnh riêng cùng cấu hình 1.800 px, ghi ma trận camera sau locate trên bản đo. 176/176 camera, tiêu cự quy về ảnh gốc 4.159 px, tìm điểm + ghép + bình sai 201,6 s. Dùng cả 5 mốc của GCP/gcp_list.txt làm điểm kiểm, 7 quan sát mỗi mốc. Không dùng mốc để căn hoặc định vị. Theo georef.ts, đưa tọa độ ảnh gốc về 1800 × 1200, quay tia bằng chuyển vị ma trận hướng, chuẩn hóa thành d. Với P = I − d dᵀ, giải tổng P nhân X bằng tổng P nhân tâm camera. So với Easting, Northing, Elevation trong latlon-easting_northing.csv.

| Mốc | ΔE cm | ΔN cm | ΔZ cm |
|---|---:|---:|---:|
| 1 | -15,3 | 37,2 | -22,6 |
| 2 | 23,4 | 30,9 | -41,4 |
| 3 | -11,1 | 2,4 | -50,9 |
| 4 | 5,8 | -45,1 | -25,1 |
| 5 | -32,5 | -35,4 | -29,0 |

RMSE ngang 39,07 cm, đứng 35,48 cm, lệch cao trung bình −33,82 cm. Đây là sai số giao hội, không phải sai số từng pixel Ortho. Chưa xác minh hệ cao độc lập. [WebSfM](https://github.com/fdahle/websfm/blob/main/docs/BENCHMARKS.md#drone-block-with-rtk-positions-helenenschacht) công bố Metashape với RTK trên bộ này đạt 12,5/235 cm, dùng hiệu chuẩn ngoài đạt 4,7/15,2 cm. Flycam ghép hệ theo tâm ảnh GPS sau bình sai. Khác phương pháp, phần cứng và chỉ 5 điểm. Chưa có GeoTIFF Metashape để đo đường nối hay độ nét cùng vùng.

## Bộ nhớ và xuất ảnh

Lượt ẩn danh đầu tiên trên bản thử cũ báo NotReadableError sau 176/176 ảnh Ortho. SPEC 118 T032 ghi nhận giới hạn Blob trong ngữ cảnh không lưu. Bổ sung kiểm tra đọc Ortho trước khi xác minh và thử lại với ô lớn hơn, giữ DEM, bỏ qua ô lưu khác kích thước. Kiểm thử giả lập lỗi đọc một lần ở GeoTIFF, kiểm tra cảnh báo và lưới thực tế. Khi phải giảm mức, độ chi tiết Ortho sẽ giảm.

## Kết quả Chạy tự động

Hồ sơ Chromium thường, tắt tự lưu, chưa đọc lại PLY từ bộ nhớ dự án. 176/176 ảnh, 52.278.930 điểm, 876,5 s, 6.025 MiB. Đã tự điều chỉnh Ortho xuống ×2 (2,179 cm/px), vùng có màu 92,81%. Trên 15 cửa sổ chung với bản 1.800 px, trung vị độ nét 0,725 so với 0,779, bước nhảy đường nối 2,214 so với 1,906. Tâm camera trùng lượt kiểm mốc.

Vì vậy khi tự lưu bật, sau khi lưu thành công, đọc lại PLY lớn từ IndexedDB nếu mã băm và kích thước khớp để trình duyệt có thể thả Blob ban đầu. Lượt bị mất thư mục ảnh giữa chừng đã loại bỏ. Tải lại OpenDroneMap/odm_data_helenenschacht eece33e9, giữ ảnh bên ngoài dự án. Đối chứng từ SPEC 118 với điểm dày 1.800 px, 15.229.686 điểm, 564,8 s, 4.609 MiB, 1,135 cm/px. So sánh tham khảo vì thay đổi cả tự lưu và cấu hình.

Lượt tự lưu trước thay đổi bề mặt chiếu. Căn 176/176 ảnh, 1800 px, 8 luồng, 8192 MiB. Dựng dày 3200 px, 52,278,930 điểm. DEM 2.045 cm/ô, Ortho 1.090 cm/px, 11898 × 14210, alpha dương 92.81%. Thời gian 717.78 giây, đỉnh renderer 6072 MiB.

Đo bằng tools/flycam/ortho_quality.py trên các cửa sổ của v1-high/high-1-quality.json. So 15 cửa sổ chung, mất 5 cửa sổ so với đối chứng. Trung vị độ nét 0.8359108071305922 so với 0.7787323267043993. Bước nhảy trung vị 1.4197673797607422 trên 21 mẫu so với 1.7401412725448608 trên 18 mẫu. Các đường nối có thể đi qua vị trí khác nhau. Chỉ một lượt hoàn tất mỗi cấu hình.

## Kiểm tra méo hình ở tán cây

Giữ DEM và nhãn camera chính của lượt tự lưu, thay riêng bề mặt chiếu màu. Lấy mẫu cách 5 ô DSM, đạo hàm sai phân trung tâm. Tỉ số diện tích chiếu có dấu so với mặt phẳng ngang tại điểm là 1 − ((X−Cx)·Zx + (Y−Cy)·Zy)/(Z−Cz). Giá trị không dương báo nguy cơ đảo chiều ảnh. Đây là chẩn đoán hình học, không phải phần trăm ảnh nhìn đẹp hơn. Không tính trộn nhiều ảnh và thay nhãn sau khi chiếu lại.

- Trên 1.779.117 mẫu có nhãn, số mẫu không dương giảm từ 80.028 xuống 780.
- Trong ô 26 m quanh E610902 N5277677 ở rìa đông nam (EPSG 32633), giảm từ 5.504 xuống 7 trên 64.008 mẫu. Ô 32 m quanh E610889 N5277685 giảm từ 2.155 xuống 10 trên 97.969 mẫu.
- Bản 7 giới hạn độ dốc theo góc nhìn, dùng lại bộ đệm lọc và không thay đổi dữ liệu DSM/DTM. Có thể còn sai lệch hoặc mất chi tiết ở vùng che khuất. Cần tạo lại Ortho để áp dụng cho kết quả cũ.
Tạo lại Ortho bằng thuật toán 7 từ bản tự lưu của lượt trên, kể cả chọn lại ảnh. 311,36 giây, đỉnh renderer 3.876 MiB. Giữ đúng mã băm PLY, DSM, DTM và mô hình căn ảnh. Lưới 11.898 × 14.210, 1,09 cm/px, phần có màu còn 91,23% so với 92,81%. Vệt kéo giảm rõ ở ô 26 m nhưng vẫn còn đường chuyển màu và phần thiếu ở biên. Qua 11 cửa sổ chung so với thuật toán 6 bật tự lưu (mất 4 cửa sổ), độ nét trung vị 0.780 so với 0.782, bước nhảy đường nối 1.444 so với 1.376. Không suy rộng kết quả này ra mọi khu vực.
