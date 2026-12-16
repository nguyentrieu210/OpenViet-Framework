# SPEC 099 · Chồng lớp lớn

Mở **Công cụ PostGIS → Trên máy → Chồng lớp**. Chọn phép tính, lớp A và lớp vùng B rồi bấm **Chạy chồng lớp**. Đảo A và B để đổi hướng phép trừ. Tải GeoJSON sau khi xem số hình. Không ghi lớp mới vào dự án. Cần quyền đọc, xử lý và xuất dữ liệu. Đồng bộ bản nháp của lớp trước khi bắt đầu.

| Phép | Kết quả |
| --- | --- |
| Cắt | Phần mỗi đối tượng A trong mặt nạ B, có thể gồm nhiều phần |
| Giao | Phần chung của hai diện phủ, hoặc phần đường, điểm A trong B |
| Trừ | Phần A nằm ngoài B |
| Hợp | Tổng diện phủ hai lớp vùng |
| Khác biệt đối xứng | Vùng chỉ thuộc một trong hai lớp |

Tính phẳng trên tọa độ WGS84 hai chiều. Các phép tập hợp giữa vùng hợp nhất phần chồng trong mỗi lớp trước khi tính. Không tạo đường hoặc điểm từ hai vùng chỉ tiếp xúc. GeoJSON chỉ gồm hình học, thuộc tính rỗng. Không hỗ trợ hình qua kinh tuyến đổi ngày, Z hoặc dữ liệu không hợp lệ. Các lớp rất rộng, yêu cầu độ chính xác địa chính và tác vụ vượt khả năng thiết bị cần kiểm tra riêng theo hệ tọa độ nguồn.

Đọc từng trang 500 bản ghi. Giới hạn tổng hai lớp 200.000 bản ghi, 1.200.000 đỉnh, mỗi hình 20.000 đỉnh, mỗi khối trao đổi 4 MiB, mỗi lượt worker 180 giây, kết quả 64 MiB. Bộ nhớ tuyến tính WASM tối đa 256 MiB, không tính RAM của trình duyệt, bản ghi đang đọc và tệp kết quả. Độ phức tạp và RAM thực tế có thể giới hạn sớm hơn. Khi dừng, kết quả tạm không được tải.

## Kiểm chứng

Trên VPS i7, Chromium với hai lớp giả lập 50.001 hình chữ nhật mỗi lớp, cả năm phép đạt. Lần thử đầu mất 1,06–1,48 giây mỗi phép, gồm tạo dữ liệu, chạy worker và đóng gói, chưa tính thời gian đọc từ mạng. Bộ nhớ tuyến tính cấp phát cuối lượt 31,06–37,56 MiB. Phép khác biệt đối xứng trả 100.002 hình. Thử riêng 50.000 vùng chung cạnh cho đúng một vùng. Đây không phải cam kết tốc độ trên điện thoại hay hình học phức tạp.

Dựng theo môi trường SPEC 090. Lệnh trong plan biên dịch Rust 1.89.0, đối chiếu nhị phân, chạy lại SPEC 090 và 091, đóng gói ứng dụng cùng ca thử Chromium. Khi sửa Rust, dùng cùng cờ liên kết như scripts/verify-overlay.mjs và cập nhật overlay.wasm.
