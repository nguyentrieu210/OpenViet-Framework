# Biên bản chạy thử OpenViệt Flycam

Ngày 15/12/2026, nhánh codex/flycam-photo-review bắt đầu tại Framework 526f07e, dùng thư viện OpenVietGis 277af6fb062c72a25c0ddd7d5a3c72eefc68d053. Trên i7-14700T, Ubuntu, CPU, dữ liệu thử tạo cục bộ. Số dưới đây là số quan sát từ các lượt chạy, có thể dao động khi chạy lại lõi trước.

| Phạm vi SPEC 030 | Phép thử và kết quả |
| --- | --- |
| FR-001, FR-002, SC-001 | EXT-03 phân biệt nội dung, tên trùng, GPS vắng, NAD27, 2 điểm từ 5 tệp. Dự án lưu bản sao ảnh và dấu đo, đọc lại SHA-256, từ chối nguồn đã bị thay. |
| FR-003, SC-002 | 8/8 JPEG cảnh bậc cao từ 50 đến 55 m, 10.552 điểm liên kết, sai số chiếu lại 0,11 px. Ca ảnh trắng không có mô hình. Đã thử cả ghép tuần tự và tất cả cặp. |
| FR-004, FR-005, SC-003 | 5 mốc khống chế và 2 điểm kiểm độc lập. RMSE ngang và đứng dưới 0,001 m trên cảnh tổng hợp đã biết tiêu cự. Dịch riêng một điểm kiểm 5 m gây từ chối xuất bản đồ, phép khớp không đổi. Có thử GPS sơ bộ và tương đối. Không diễn giải sai số tổng hợp thành độ chính xác ngoài thực địa. |
| FR-006, FR-007, SC-004 | Khoảng 3,56 triệu điểm stereo, khoảng 127 nghìn mặt, 77% khung bình đồ có dữ liệu. Kiểm tra PLY nhị phân, chỉ mục OBJ, ảnh phủ và các GeoTIFF EPSG 32648, giá trị ô trống. Hình 3 × 4 m có diện tích 12 m² và đường chéo 5 m. |
| FR-008, SC-005 | Electron 45.7.0 trên Linux cô lập mở dự án, thử hủy và chạy lại, xem 3D, bình đồ, đo, tải báo cáo, mở lại kết quả, đổi tên làm mất hiệu lực kết quả, lưu và mở dự án. |
| FR-009, FR-010, SC-006 | 72 ảnh tổng hợp khác vị trí, 4.000 × 3.000 px, 589.647.618 byte, tuyến tuần tự Tiết kiệm, chỉ căn ảnh, 72/72 camera, 30.362 điểm, 0,167 px, 236,96 giây xử lý, RSS đỉnh tiến trình 1.136.688 KiB. Một phép thử riêng lặp 8 góc nhìn có thêm nhiễu gặp cảnh báo ma trận suy biến. Không có bằng chứng về quy mô tối đa, không ngoại suy tốc độ dựng dày. Bốn cấu hình được kiểm tra ở giao diện và hàm chọn tham số. |
| FR-011, SC-007 | Kiểm tra tệp Windows x64, giao diện khởi động và bộ xử lý Windows chạy qua Wine 11. Bộ xử lý Windows chạy cảnh 8 ảnh đến báo cáo và GeoTIFF. Giao diện và nghiệp vụ liên thông được thử trên Linux. Chưa thử máy Windows vật lý, chưa ký mã. |
| FR-012 đến FR-014, SC-008 | Máy chủ S3 giả lập trên HTTPS loopback ghi 51 yêu cầu có chữ ký, nhận 15 WebP, map.json và index.html. Trình duyệt giải mã ảnh và đổi zoom. Ca riêng kiểm tra từ chối quyền, xung đột, không ghi đè trang khác, tái sử dụng dữ liệu, ô trong suốt và phạm vi. Không có quyền hoặc dữ liệu S3 thật được sử dụng. |

## Cách tái hiện
Dùng lệnh kiểm tra của plan.md qua spec-gate, tiếp theo e2e/flycam.desktop.mjs với Electron và Chromium trong môi trường thử. Dùng fixture.large để tạo lại bộ tải lớn và chuyển thư mục tới flight.run. Không lưu mật khẩu thử hoặc dữ liệu dự án trong mã. Chỉ đưa gói cài đặt vào sử dụng rộng sau khi kiểm thử Windows đích, kiểm tra nguồn, giấy phép, chữ ký và dữ liệu thực tế.
