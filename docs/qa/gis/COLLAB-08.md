# COLLAB-08 · Đo khi kéo

Result: DEV

Đặt OVF_PERF_FULL=1 cho đợt kiểm chứng. Bộ đo chạy riêng sau khi các ca song song đóng. Kích thước cửa sổ 1280×800, 1440×900 và 1920×1080. Sau khi nạp dự án, xoay 89,4° và nghiêng 20°, làm nóng 500 ms rồi kéo 3 lượt 10 giây mỗi kích thước. Mặc định chỉ kiểm tra nhanh luồng đo.

Nhật ký GIS load ghi thời gian từ đầu điều hướng đến khung có ô đã nạp, kích thước vùng bản đồ, CPU, trình duyệt và GPU. GIS drag ghi số yêu cầu ô mới, số khung, thời gian p95 và lớn nhất (ms), số khung thiếu ô đã nạp trong DOM. Dữ liệu giả lập, ảnh tổng hợp và chuyển động lập trình theo requestAnimationFrame. Không suy ra độ trễ mạng thật hay việc GPU đã vẽ đủ mọi pixel. Kết hợp kiểm tra đổi mức trong spatial-tools.local. Sau lượt cuối, chủ động làm mất ngữ cảnh WebGL, kiểm tra SVG còn dữ liệu, giữ tâm và di chuyển được. Cần đối chiếu trên GPU tham chiếu.

Mốc trước thay đổi e78e071, p95 (ms) trên Chromium 141 SwiftShader của i7-14700T ở 1280 là 26,1 / 25 / 26,7, ở 1440 là 32,8 / 32,7 / 32, ở 1920 là 58,6 / 60,1 / 58,6. Ca mới kiểm kích thước bộ đệm vector khi kéo trên màn hình lớn và sau khi nhả.

Trước T146, Chromium 141 SwiftShader trên i7, ba lượt 10 giây mỗi cỡ. p95 ở 1280 là 28,4 / 27,9 / 27, ở 1440 là 29 / 28,4 / 28,1, ở 1920 là 36,2 / 35,2 / 35,1 ms. Không gặp khung mất toàn bộ ô đã nạp. Kiểm thêm khôi phục cả chiều rộng và chiều cao khi nhả chuột.

T172 · Bản 3759198ad4239326e3cbcc465c93a5e20a2afb5f, Chromium 141.0.7390.37, Intel i7-14700T, ANGLE SwiftShader, ảnh giả lập. Khi máy chủ đang tải cao, mẫu ngắn 450 ms cho p95 143,5 / 122,3 / 102,9 ms. Mẫu này chỉ có 8 hoặc 9 khung mỗi cỡ. Mục tiêu 33 ms chưa được bảo đảm khi nhiều tác vụ chạy cùng lúc.

Sau khi kết thúc các lượt kiểm song song, chạy riêng OVF_PERF_FULL=1 với ba lượt 10 giây mỗi cỡ. P95 theo thứ tự lượt đo ở 1280 là 22,2 / 21 / 23,5 ms, 1440 là 25,7 / 24,9 / 25,3 ms, 1920 là 24,6 / 24,5 / 24,7 ms. Mỗi lượt có 448–552 khung, không có mẫu mất toàn bộ ô đã nạp. Đây là phép kiểm trạng thái ô ảnh trên trình duyệt, chưa kết luận bằng phân tích từng pixel của GPU vật lý.

c657b6c · i7-14700T, 8 CPU khả dụng, Chromium 141.0.7390.37, Vulkan SwiftShader và ảnh mô phỏng. Kéo khi xoay 89,4°, nghiêng 20°, ba lượt 10 giây mỗi cỡ. Ở 1280 / 1440 / 1920 px khi các trình duyệt khác cùng chạy, p95 lần lượt là 91,5–97–87,7 / 94,7–92,4–85,6 / 68,5–68,9–66 ms. Sau khi các trình duyệt kia đóng, kết quả là 19,9–21,7–22,6 / 26,2–24,4–24,1 / 23,8–25,1–24,4 ms. Chỉ lần chạy riêng đạt 33 ms. Cả hai lượt không ghi nhận mất hết thẻ ảnh đã nạp, không dùng chỉ số này để khẳng định mọi pixel có ảnh hoặc không có nháy trên GPU người dùng.

f54fefb (2026-12-17, nhánh claude/029-collab, mã nguồn không đổi) · i7-14700T, 8 CPU, HeadlessChrome 160.0.8195.19, ANGLE Vulkan SwiftShader, ảnh giả lập, `OVF_PERF_FULL=1`, ba lượt 10 giây mỗi cỡ, p95 theo thứ tự lượt (ms).

- Đợt A, máy dùng chung có 7–14 tiến trình Chromium của agent khác, tải 1 phút 7,9–10,8: 1280 là 46,2 / 43,3 / 43,2, 1440 là 61,6 / 60,5 / 56,8, 1920 là 51,5 / 43,9 / 52,1. Không đạt 33 ms.
- Đợt B, lúc bắt đầu không có Chromium khác, tải 1 phút 4,9 nhưng tải 5 phút còn 12,6: 1280 là 18,3 / 17,1 / 17,3, 1440 là 26,1 / 33,2 / 30,3, 1920 là 22,3 / 21,7 / 21,6. Một lượt ở 1440 vượt 33 ms.
- Đợt C, không có Chromium khác, tải 1 phút 3,9: 1280 là 17,4 / 17,4 / 17,3, 1440 là 22,4 / 22,4 / 21,5, 1920 là 21,9 / 22,4 / 22,9. Thời gian đến khung đầu có ô ảnh là 675 / 611 / 719 ms. Lúc nạp có 12 / 12 / 39 yêu cầu ô. Mỗi lượt kéo có 0–3 yêu cầu ô mới và 535–600 khung.

Cả ba đợt không có khung mất toàn bộ ô đã nạp. Ở 1920, bộ đệm vector nhỏ hơn khi kéo và trở lại đúng kích thước sau khi nhả. Mất WebGL vẫn chuyển sang SVG, giữ tâm và di chuyển được. Mục tiêu 33 ms chỉ đạt khi máy không có trình duyệt khác. Đợt B cho thấy 1440 dễ vượt ngưỡng khi máy vừa hết tải. Chưa đo trên GPU vật lý.
