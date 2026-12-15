# DOCK-03 · Trình duyệt PostGIS

Result: DEV

Trên 1599f3d, nút Mở lớp không có thuộc tính draggable và bộ lọc chỉ xét tên nguồn. Đối chiếu quy tắc phân trang apps/frontend/src/source-browser.ts tại 0c49d376. Khớp theo tên lớp, tên hiển thị riêng, nguồn, trường và EPSG. Không đưa mã dự án hoặc nội dung đối tượng vào DataTransfer. Phiếu kéo chỉ có hiệu lực trong ngữ cảnh hiện tại. Khi thả phải kiểm tra lại quyền, phiên bản và tải trang đầu thành công trước khi hiện lớp.

Chromium dùng nguồn tên khác lớp, lớp vùng đang ẩn. Xem metadata, kéo, xác minh lớp hiện và trở thành lớp hoạt động. Đổi phiên bản hoặc thu quyền trong lúc kéo phải từ chối. Thử thêm mã lặp, nguồn đã nghỉ và cursor lặp. Chưa đối chiếu trực tiếp QGIS và tình huống hai tổ chức thật cùng làm việc.
