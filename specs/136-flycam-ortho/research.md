# Thực nghiệm

Dữ liệu OpenDroneMap/odm_data_helenenschacht tại eece33e9ece2ff358a7bdc02e1db6f67925e00c4, 176 JPEG. Chạy Chromium CPU trên VM 8 vCPU, giữ tự lưu, cạnh căn 1800 px, điểm dày 3200 px, DEM và Ortho ×1. Không dùng mốc trong bước GPS. Kiểm tra độc lập bằng giao hội các tia đánh dấu trên ảnh gốc theo đúng thứ tự tên tệp. Mẫu hình học cách 5 ô DEM, đo định thức tương đối của phép chiếu so với mặt phẳng ngang cùng điểm. Đếm đảo chiều khi không dương, co khi dưới 0,5 kể cả đảo chiều, giãn khi trên 1,5.

Đối chiếu công khai tại https://github.com/fdahle/websfm/blob/main/docs/BENCHMARKS.md mục helenenschacht. Metashape 176/176, XY/Z lần lượt 12,5/235 cm, với hiệu chuẩn ngoài 4,7/15,2 cm. Khác máy, không có ảnh GeoTIFF đối chứng. Không so thời gian SfM với toàn quy trình. WebGPU kiểm tra trên SwiftShader, chưa đo GPU vật lý.
