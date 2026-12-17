# PROC-06 · Mô hình xử lý vector

Result: DEV

Đối chiếu ProcessingModeler.tsx, model-run-journal.ts tại 0c49d376 với processing_models.rs tại 277af6fb.
Ca tự động dựng hai nhánh dùng chung nguồn, ngăn vòng và bước thiếu, lưu rồi mở lại sau F5, mất phản hồi tại bước thứ hai, chặn nguồn đổi và phục hồi đúng mã gửi.
Kịch bản máy chủ dùng dự án cô lập, lưu và cập nhật theo revision, thử xung đột rồi chạy vùng đệm, trọng tâm và bao lồi.
Nhật ký trong thẻ trình duyệt chỉ chứa mã và hàm băm. Mỗi bước tạo lớp riêng. Dừng không xóa lớp đã tạo.
Chưa đối chiếu mô hình raster, hai người thật đồng thời và khôi phục khi mất hẳn bộ nhớ phiên.

T150 Khôi phục sơ đồ đã lưu sau F5 bằng MODELER qua Ctrl+K. Không tự chạy mô hình.

Đợt proc-output trên f54fefb: ca trình duyệt lưu mô hình phiên bản 1, máy chủ giả trả 409 khi cập nhật vì phiên bản đã lên 2. Giao diện báo phiên bản đã đổi, không ghi đè, danh sách đọc lại v2, rồi Lưu bản sao tạo mô hình mới. Bản sao giữ nguyên tên đang sửa.
