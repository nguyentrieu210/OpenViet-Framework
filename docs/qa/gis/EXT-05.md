# EXT-05 · Liên kết vào dự án

Result: DEV

Kiểm đường dẫn cũ trên shell, UUID, đổi tổ chức và mất quyền. Bộ tích hợp dùng phiên giả, chưa kiểm MFA và lời mời thật.

Chạy bằng `node scripts/verify-gis.mjs` trên i7.

T177 · Một lượt ở b9ef9cd hết thời gian chờ token mới sau lỗi 503. Trước đây bộ thử chờ 120 ms từ khi nhận yêu cầu và 200 ms sau lần đổi người dùng. Nay giữ phản hồi đầu để xác nhận token cũ, quan sát thời điểm trình duyệt đăng ký bộ hẹn 15 giây, lịch gia hạn và thời hạn cuối rồi mới tua đồng hồ Playwright. Kiểm ba yêu cầu, một phiên được cấp, cùng thành viên và đúng PKCE. Không can thiệp thời gian hoặc mã xác thực của ứng dụng thật.

Lượt 17/12 trên i7 từ f54fefb cùng ca mới, Chromium 160.0.8195.19 headless, phiên quản trị giả lập. Ca Node mới gọi safeReturnTo và pendingDestination. Liên kết GIS và ERP gis-expenses giữ đúng ovg_org, ovg_project ở dạng chữ thường và bỏ token, code. Đường dẫn cũ /organizations/…/projects/…/map trả về /app của GIS. Tham số dự án lặp hoặc thiếu trả về trang gốc. Tài khoản chưa có tổ chức chỉ đến /setup. e2e/parity/EXT-01…12 đạt 24/24. Chưa kiểm bằng trình duyệt cảnh ERP chạy dạng ứng dụng dịch vụ nhận dự án sau khi đăng nhập.
