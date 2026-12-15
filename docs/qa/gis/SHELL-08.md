# SHELL-08 · Ranh giới phiên GIS

Result: DEV

Tại c7cdd82, kiểm tra định kỳ kết thúc ngay sau khi nhận phiên hợp lệ, chưa xác minh người dùng còn trong dự án đang mở. Trên Chromium và API giả lập, ngắt kết nối, kiểm tra vùng làm việc tạm khóa, kết nối lại, giảm quyền dự án, mở lại chỉ đọc và giả lập 401. Dự án rỗng vẫn tạo lớp được cho đến khi mất quyền thành viên. Kiểm tra lại khi đổi tiêu điểm, đổi phiên và định kỳ 45 giây. Không gửi lại thao tác ghi.

Còn cần kiểm chứng với hai tài khoản thật, thu hồi quyền giữa thao tác lưu và lỗi mạng dài hạn.
