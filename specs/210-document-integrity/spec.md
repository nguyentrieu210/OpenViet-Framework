# Toàn vẹn chứng từ

FR-2101 Khi nộp hoặc duyệt, hệ thống lưu đúng dữ liệu đã kiểm tra, gồm cả giá trị mặc định vừa điền. Đổi giá trị mặc định về sau không làm đổi chứng từ đó, báo cáo hay nhật ký của nó.

FR-2104 Khi một trường tham gia ràng buộc không trùng vừa có giá trị mặc định mà bản nháp chưa lưu, hệ thống yêu cầu lưu lại bản nháp trước khi nộp hoặc duyệt để kiểm tra trùng.

FR-2102 Kỳ `.YYYY.` và `.MM.` trong số chứng từ tính theo giờ Việt Nam (UTC+7).

FR-2103 Người dùng bị giới hạn phạm vi dữ liệu không gắn được bản ghi ngoài phạm vi vào dòng chi tiết. Quy tắc và lỗi trả về giống trường liên kết ở phần đầu chứng từ.

SC-2101 Các ca thử chạy trên cả kho bộ nhớ và PostgreSQL với vai trò không vượt RLS.

## Giới hạn

- Chứng từ đã nộp trước thay đổi này mà thiếu trường vẫn hiện giá trị mặc định hiện tại, vì giá trị lúc nộp chưa từng được lưu.
- Người bị giới hạn phạm vi không sửa, nộp hay duyệt được chứng từ đã có dòng ngoài phạm vi, giống trường liên kết ở phần đầu.
- Giá trị mặc định của trường liên kết được lưu khi nộp, giống khi lưu bản nháp, nên có thể đưa chứng từ vào phạm vi xem của người khác.
- Số chứng từ đã cấp giữ nguyên.
- Múi giờ cố định cho mọi tổ chức. Cần cấu hình riêng khi có tổ chức ở múi giờ khác.
