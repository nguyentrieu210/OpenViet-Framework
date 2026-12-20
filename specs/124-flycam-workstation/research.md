# Kiểm chứng Workstation

## Quy trình

Chromium headless với GPU tắt, máy ảo i7-14700T, 8 vCPU, 16 GiB. Chọn thư mục 176 JPEG Helenenschacht của OpenDroneMap tại eece33e9ece2ff358a7bdc02e1db6f67925e00c4. Tự lưu bật, GPS, không nhập trọng số hoặc hệ số camera. Căn 1800, dày 3200, DEM và Ortho ×1, 8 luồng và ngân sách 8192 MiB. Đo từ Chạy tự động đến hết trạng thái bận. RSS là đỉnh tiến trình kết xuất, không phải RAM toàn hệ thống. Máy chia sẻ tải với kiểm thử, không dùng một lượt để kết luận tốc độ.

| Lượt | Toàn bộ (s) | RSS (MiB) | Căn | Điểm dày | Ortho (cm/px) |
|---|---:|---:|---:|---:|---:|
| Trước (SPEC 123) | 717,78 | 6072 | 176 | 52.278.930 | 1,090 |
| Thử lần đầu, trước khi giảm bộ giải mã | 747,73 | 6005 | 176 | 52.278.930 | 1,195 |

Lần thử đầu có độ phủ alpha 91,23%, chỉ số nét trung vị 0,734, bước màu qua đường nối 1,468. Tăng chi phí tần số cao làm lưới thưa hơn. Vì vậy bản phát hành thử giảm số bộ giải mã trước khi tăng kích thước ô. Đo lại từ đầu và ghi kết quả cuối trong PR. Đối chiếu cùng cửa sổ bằng tools/flycam/ortho_quality.py và nhãn xuất từ trang có ?orthoLabels.

## Độ chính xác

Dùng 35 dấu của 5 mốc trong GCP/gcp_list.txt, 7 tia mỗi mốc. Dùng hướng, tâm và nội tại trong report.json, quy đổi pixel từ 5472 × 3648 về lưới căn, giao hội bình phương tối thiểu và tính RMSE so với GCP/latlon-easting_northing.csv. Sai số ngang và cao 39,07 và 35,48 cm, lệch cao trung bình −33,82 cm. Tất cả mốc độc lập, không dùng khớp GPS thay sai số mốc.

Đối chiếu [bảng WebSfM](https://github.com/fdahle/websfm/blob/main/docs/BENCHMARKS.md) cho Metashape dùng RTK trên cùng bộ ảnh, 12,5 và 235 cm, khi cố định toàn bộ hiệu chuẩn ngoài là 4,7 và 15,2 cm. Thiết lập khác nhau. Không có phép đo Metashape cùng máy hoặc GeoTIFF đối chứng.

## Tương thích

Chromium tạo 12 worker SIMD, khớp phép quét tuần tự. SwiftShader so khớp CPU trên CHM và phân lớp 1.048.583 ô, gồm NoData và ô cuối không đầy. Kiểm lỗi đọc GPU giữa chừng, tái tạo CPU. Không có card rời trên máy ảo. Mô phỏng 32 CPU logic và 64 GiB cho 28 luồng, 40 GiB, khi trình duyệt chỉ báo 8 GiB cho 20 luồng, 5 GiB. Không suy diễn tốc độ RTX từ SwiftShader.

Bộ 8 ảnh thử nghiệm đã chạy với k1 = 0,00001, sai số GPS = 3 m, đọc ảnh nguồn, ghép vùng bán kính 2 m, báo dùng lại DEM và hiện hoàn tác. Không coi kiểm thử tổng hợp là chứng nhận độ chính xác trắc địa.

## Đo lại sau khi điều chỉnh bộ giải mã

Bản ưu tiên chi tiết giữ 11.898 × 14.210, 1,08968 cm/px, phủ alpha 91,2295%, 176/176, 52.278.930 điểm và cùng sai số 5 mốc. 865,818 s, đỉnh 6.093 MiB, kiểm thử chạy đồng thời. 11/48 cửa sổ đủ điều kiện đối chiếu. Nét tăng 0,7804 lên 0,7980. Bước sáng trung vị tăng từ 1,4436 (15 đường cũ) lên 2,1614 (16 đường mới). Đo chéo ở chính 15 đường cũ cho 1,5169 trên ảnh mới, ở 16 đường mới cho 1,2916 trên ảnh cũ. Chưa chứng minh giảm vết nối. Giữ ghép mềm mặc định với 14 byte/ô và cho chọn Graph Cut hai dải tần với 17 byte/ô. Các số 865,818 s và 6.093 MiB là của chế độ thử nghiệm, không gán cho chế độ mặc định. Kiểm lại hai chế độ trên dữ liệu nhỏ sau khi bổ sung lựa chọn.
