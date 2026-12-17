# EXT-02 · Khảo sát và ERP

Result: DEV

Từ chối quyền, sai tọa độ hoặc cũ, xác nhận mở biểu mẫu điểm mà chưa ghi. Kiểm tham số ERP, chưa kiểm nối phiếu thật hoặc GPS phần cứng.

Chạy bằng `node scripts/verify-gis.mjs` trên i7.

Lượt 17/12 trên i7 từ f54fefb cùng ca mới, Chromium 160.0.8195.19 headless, phiên quản trị giả lập. Ca trình duyệt giả lập lần một từ chối quyền, lần hai mất tín hiệu (mã 2) rồi mới có vị trí ±8 m. Panel báo riêng từng lỗi, chỉ gọi định vị khi bấm và không ghi khi hủy biểu mẫu. Chưa thử GPS phần cứng.
