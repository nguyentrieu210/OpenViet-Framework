# Dữ liệu
Project.version bằng 1. Project.id là UUID của ảnh chụp trạng thái dự án. Project.photos giữ thứ tự, tên, SHA-256 và tệp JPEG theo chỉ số. Đọc từng tệp theo năng lực máy, không dùng hạn ngạch bộ ảnh. Marker.id duy nhất, Marker.role là control hoặc check. Marker.xyz theo mét, Marker.observations dùng chỉ số ảnh từ 0 và pixel gốc. Mỗi ảnh có nhiều nhất một quan sát trên mỗi mốc. Run.id là UUID mỗi lần xử lý. Run.project tham chiếu Project.id. Report ghi chế độ, nguồn, đơn vị, số liệu và cảnh báo. Các sản phẩm chỉ thuộc lần chạy đã xác minh.

Profile lưu chế độ, luồng, RAM, cỡ ảnh, ghép cặp và sản phẩm. Đích S3 nằm ngoài dự án. Mỗi phiên bản web có khóa theo nội dung và chỉ mục trỏ bản hiện hành.
