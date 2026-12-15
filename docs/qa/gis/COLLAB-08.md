# COLLAB-08 · Đo khi kéo

Result: DEV

Đặt OVF_PERF_FULL=1 cho đợt kiểm chứng. Bộ đo chạy riêng sau khi các ca song song đóng. Kích thước cửa sổ 1280×800, 1440×900 và 1920×1080. Sau khi nạp dự án, xoay 89,4° và nghiêng 20°, làm nóng 500 ms rồi kéo 3 lượt 10 giây mỗi kích thước. Mặc định chỉ kiểm tra nhanh luồng đo.

Nhật ký GIS load ghi thời gian từ đầu điều hướng đến khung có ô đã nạp, kích thước vùng bản đồ, CPU, trình duyệt và GPU. GIS drag ghi số yêu cầu ô mới, số khung, thời gian p95 và lớn nhất (ms), số khung thiếu ô đã nạp trong DOM. Dữ liệu giả lập, ảnh tổng hợp và chuyển động lập trình theo requestAnimationFrame. Không suy ra độ trễ mạng thật hay việc GPU đã vẽ đủ mọi pixel. Kết hợp kiểm tra đổi mức trong spatial-tools.local. Sau lượt cuối, chủ động làm mất ngữ cảnh WebGL, kiểm tra SVG còn dữ liệu, giữ tâm và di chuyển được. Cần đối chiếu trên GPU tham chiếu.

Mốc trước thay đổi e78e071, p95 (ms) trên Chromium 141 SwiftShader của i7-14700T ở 1280 là 26,1 / 25 / 26,7, ở 1440 là 32,8 / 32,7 / 32, ở 1920 là 58,6 / 60,1 / 58,6. Ca mới kiểm kích thước bộ đệm vector khi kéo trên màn hình lớn và sau khi nhả.

Trước T146, Chromium 141 SwiftShader trên i7, ba lượt 10 giây mỗi cỡ. p95 ở 1280 là 28,4 / 27,9 / 27, ở 1440 là 29 / 28,4 / 28,1, ở 1920 là 36,2 / 35,2 / 35,1 ms. Không gặp khung mất toàn bộ ô đã nạp. Kiểm thêm khôi phục cả chiều rộng và chiều cao khi nhả chuột.
