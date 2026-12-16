# Tích hợp vào GisMap và GeometryReview
Dùng bộ đệm Float64 cho sự kiện tương tác, tách tính toán tập hình khỏi luồng UI. Tái sử dụng geo, i_overlay, geojson. Kiểm tra nhánh phát hành và bản web trước phát hành. Không thay API.
Verification: node scripts/verify-direct.mjs

## Giới hạn và phương án dự phòng
- Chạy fast.wasm khi số hóa. Giới hạn 65.536 đỉnh cho bộ đệm 2D. Dùng JS khi tải lỗi hoặc vượt giới hạn. Dịch và xoay dùng EPSG:3857, không dùng làm độ dài thực địa.
- direct.wasm đọc tối đa 8 MiB trong 12 giây. Giữ xác nhận của người dùng, bản sao thuộc tính, mã được chọn và kiểm tra phiên bản. Trả về trình xem trước máy chủ nếu phép cắt hoặc ghép không giải được tại máy. Không gửi thuộc tính cho worker.
- Gỡ phần và vòng trong theo chỉ số, tính lại khi đổi phần. Bản sửa do máy chủ đề xuất vẫn phải được đối chiếu với dữ liệu nguồn. Không thay thế kiểm tra quy tắc toàn lớp của máy chủ.
- Chạy trên dữ liệu giả. Xác minh ảnh nhị phân tái tạo được, mã TypeScript, Vite, Chromium, trùng ID, Z/M, hình tự cắt, mất quyền, xung đột và không gửi lại sau mất phản hồi.
