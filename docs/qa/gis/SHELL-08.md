# SHELL-08 · Ranh giới phiên GIS

Result: DEV

Tại c7cdd82, kiểm tra định kỳ kết thúc ngay sau khi nhận phiên hợp lệ, chưa xác minh người dùng còn trong dự án đang mở. Trên Chromium và API giả lập, ngắt kết nối, kiểm tra vùng làm việc tạm khóa, kết nối lại, giảm quyền dự án, mở lại chỉ đọc và giả lập 401. Dự án rỗng vẫn tạo lớp được cho đến khi mất quyền thành viên. Kiểm tra lại khi đổi tiêu điểm, đổi phiên và định kỳ 45 giây. Không gửi lại thao tác ghi.

Còn cần kiểm chứng với hai tài khoản thật, thu hồi quyền giữa thao tác lưu và lỗi mạng dài hạn.

Mốc f54fefb · Ca cũ chờ nút Kết nối lại sau khi ngắt mạng nên báo "element(s) not found". Nguyên nhân nằm ở ca thử. Từ 78b5718 (SPEC 114), lần kiểm tra định kỳ gặp lỗi mạng chỉ hiện "Mất kết nối" và giữ vùng làm việc để sửa cục bộ. Bản cũ 0c49d376, apps/frontend/src/LiveApp.tsx dòng 472–475, cũng chỉ theo dõi trạng thái mạng và nhật ký chờ đồng bộ, không khóa vùng làm việc. Khóa vùng làm việc chỉ áp dụng khi máy chủ trả lỗi. Ca mới kiểm ba ý. Ngắt mạng thì vùng làm việc không bị khóa, bản đồ và nút Chỉnh sửa vẫn dùng được, có mạng lại thì thông báo biến mất. Máy chủ trả 503 thì vùng làm việc bị khóa, phải bấm Kết nối lại. Phiên trả về tổ chức khác hoặc tài khoản khác thì đóng dự án, gỡ cây lớp và bản đồ, rồi mở lại được sau khi phiên đúng. Chạy trên Chromium với API giả lập, ba ca đạt, không ghi dữ liệu.
