# EDIT-03 · Bản nháp và biên nhận

Result: DEV

Đối chiếu AdvancedEditor.tsx tại 0c49d376. Hủy nháp, lưu điểm mất phản hồi, tìm lịch sử hai lần và chỉ một lần ghi trên trình duyệt với API mô phỏng. Kiểm 200 giao dịch gần nhất. Không khẳng định đã có khôi phục nháp qua F5 hoặc khi đổi dự án.

T183 · Từ SPEC 092 T002, kiểm trên lô lưu tại thiết bị. Khi mất phản hồi, chỉ dùng Đối soát, giữ thuộc tính, không gửi lại. Sau khi tìm được đúng biên nhận mới gỡ lô. Ca EDIT-02 theo dõi đối tượng trước và sau khi đồng bộ.

T189 · Mô phỏng mất quyền tạo, xuất và đọc khi biểu mẫu đang mở. Nháp cục bộ có thể giữ sau F5, không phải dữ liệu đã ghi trên PostGIS. Xuất bản nháp yêu cầu trực tuyến, kiểm tài khoản, nguồn, lược đồ và quyền xuất trước khi tải. Nháp đã gửi chỉ được đối soát kể cả khi quyền ghi bị thu hồi.
