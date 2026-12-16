# EDIT-03 · Bản nháp và biên nhận

Result: DEV

Đối chiếu AdvancedEditor.tsx tại 0c49d376. Hủy nháp, lưu điểm mất phản hồi, tìm lịch sử hai lần và chỉ một lần ghi trên trình duyệt với API mô phỏng. Kiểm 200 giao dịch gần nhất. Không khẳng định đã có khôi phục nháp qua F5 hoặc khi đổi dự án.

T183 · Từ SPEC 092 T002, kiểm trên lô lưu tại thiết bị. Khi mất phản hồi, chỉ dùng Đối soát, giữ thuộc tính, không gửi lại. Sau khi tìm được đúng biên nhận mới gỡ lô. Ca EDIT-02 theo dõi đối tượng trước và sau khi đồng bộ.
