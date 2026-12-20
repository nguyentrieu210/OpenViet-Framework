# Flycam web · Workstation
FR-1241 FLY-124 Hiệu chỉnh Brown và trượt ngang theo dòng quét, mặc định giữ nguyên.
FR-1242 FLY-125 Tinh chỉnh với trọng số GPS/RTK và GCP, tách điểm kiểm tra.
FR-1243 FLY-126 Ưu tiên một nguồn chi tiết tại vùng có thị sai.
FR-1244 FLY-127 Tối ưu đường nối bằng graph cut và ghép đa băng tần.
FR-1245 FLY-128 Xuất CHM và phân loại bề mặt từ DSM và DTM.
FR-1246 FLY-129 Nhận diện Workstation, ngân sách theo bước, WebGPU đa hãng và CPU dự phòng.
FR-1247 FLY-130 Tách tự động và nâng cao, hiển thị tài nguyên.
FR-1248 FLY-131 Áp dụng hoặc hủy an toàn, bảo toàn khôi phục.
FR-1249 FLY-132 Vừa khung, 1:1, toàn màn hình, xem và sửa nguồn vùng Ortho.
FR-1250 FLY-133 Cảnh báo chất lượng, tài nguyên và độ chính xác.
FR-1251 FLY-134 Chuyển kết quả sang GIS và 3D.
FR-1252 FLY-135 Đo trên 176 ảnh, đối chiếu Metashape và ghi rõ giới hạn.
SC-1241 Kiểm tự động 32 CPU logic vượt 8 luồng, CPU yếu giảm tải, chạy trình duyệt và kiểm kết quả trên ảnh thật. Phân biệt số đo thật với mô phỏng.

## Phạm vi kiểm chứng

- FLY-124/125 dùng thông số Brown theo cạnh dài và trượt ngang tuyến tính theo hàng. Bình sai luân phiên điểm 3D và tịnh tiến, giữ hướng và nội tại cố định. Điểm kiểm chỉ dùng để đánh giá. Phải bật trọng số GPS để dùng RtkFlag 50, lấy độ lệch lớn nhất của ba trục. Phối hợp GPS với GCP chỉ khi người dùng xác nhận cao ellipsoid.
- FLY-126/127 dùng nhãn ảnh nhìn thấy, tối ưu các lát cắt nhị phân theo hàng và cột, trộn tần số thấp và giữ chi tiết của nguồn trội. Phiên bản ô 8 cho tùy chọn ưu tiên chi tiết, 9 cho ghép mềm mặc định. Không dùng lại ô chéo giữa hai chế độ. Không cam kết cực tiểu toàn cục hay phục hồi vật bị che.
- FLY-128 xuất GeoTIFF theo yêu cầu. Mã 2, 3 và 5 là ngưỡng chiều cao của bề mặt, không phân biệt nhà và cây. Vùng NoData giữ -9999.
- FLY-129/130 bật Workstation khi trình duyệt báo ít nhất 12 CPU logic và 8 GiB. Dự phòng 1/8 CPU, mỗi luồng tối thiểu 256 MiB, bước tìm điểm tính riêng. Giới hạn thủ công theo CPU nhìn thấy. Ưu tiên adapter hiệu năng cao, có CPU dự phòng. Không dùng CUDA trực tiếp.
- FLY-131/132 Đóng bỏ bản nháp, Áp dụng ghi cấu hình. Vùng ưu tiên hình tròn tối đa 100 m, có hoàn tác. Ảnh nguồn là nhãn ưu tiên của ô, có thể khác nguồn thực tế khi bị che. Khi sửa vùng, giữ DEM và tính lại Ortho.
- FLY-133/134 báo tài nguyên, vùng thiếu, camera và chiếu lại. Chuyển GeoTIFF và PLY khi có Workbench. Bản độc lập dùng tệp GIS, PLY và LAS.
- FLY-135 đo thời gian toàn quy trình, RSS renderer, lưới, mức phủ, nét, đường nối và sai số 5 điểm. Tách đối chiếu công bố với thử nghiệm thiết bị.
