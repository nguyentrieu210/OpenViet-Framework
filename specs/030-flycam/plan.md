# Kế hoạch Flycam

## Summary
Mở rộng HostedFlycam tại điểm vào sẵn có. Tách gói dự án khỏi kết quả. Bộ xử lý độc lập chạy ngoại tuyến theo yêu cầu. Không mở cổng dịch vụ. Tải WebP qua S3 khi có lệnh riêng, kiểm tra bằng kho giả lập.

## Technical Context
React và TypeScript. Electron cô lập giao diện, chỉ cấp thao tác tệp do người dùng chọn. Thư mục dự án có danh mục và băm theo tệp. Tách ô, dùng tệp ánh xạ bộ nhớ và biên nhận tiến độ. Bộ xử lý dòng lệnh dùng PyCOLMAP và OpenCV CPU nội bộ, gọi chương trình Rust độc lập liên kết ovg-processing từ checkout OpenVietGis đã ghim. Không đưa mã AGPL vào bundle Framework. Rasterio kiểm tra và ghi GeoTIFF. Tách môi trường cài đặt và dữ liệu thử khỏi production.

Giữ báo cáo ảnh bay từ Workbench, dùng lại SHA-256 của ảnh đã đọc. Kiểm tra đường dẫn ZIP trên giao diện web, kiểm tra toàn vẹn gói và luồng tải qua HTTPS. Tách gói tải khỏi thư mục thay đổi theo phiên bản của giao diện.

## Constitution Check
Giữ một Workbench, không đổi quyền, API, danh tính hay dự án quản lý. Công cụ chỉ nhận tệp được chọn, không cài web server Python. Kiểm tra sau thiết kế giữ nguyên biên file của SPEC 006. Quy tắc SPEC 029 giữ ca EXT-03 và chạy lại bộ GIS.

## Project Structure
Ứng dụng tại apps/web/src/flycam. Bộ xử lý ngoại tuyến tại tools/flycam. Ca kiểm thử tại e2e/parity, scripts và tools/flycam. Chạy với Python môi trường riêng và FLYCAM_KERNEL trỏ tới bản dựng Rust. Chỉ dùng ảnh tổng hợp.

Verification: node scripts/verify-flycam.mjs
