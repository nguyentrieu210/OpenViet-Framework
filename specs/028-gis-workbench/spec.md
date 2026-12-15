# SPEC 028 — Kiểm tra GIS trong Workbench

Phạm vi của đợt này là GIS desktop thuộc Framework. Mốc đối chiếu là OpenVietGis 0c49d376 và ảnh người dùng. SPEC 006 và quyền tổ chức hiện hành vẫn áp dụng.

## US1 (P1) Giới hạn công việc của agent

- FR-001 Gắn mỗi lần sửa với đặc tả, kế hoạch, task có đường dẫn cụ thể và cách kiểm tra. Đọc và rà soát vẫn hoạt động khi chưa có task.
- FR-002 Từ chối patch ngoài task khi có tích hợp Codex và chặn commit Git cục bộ thiếu phạm vi hoặc bằng chứng kiểm tra khớp nội dung.
- SC-001 Thử thiếu task, sai task, đường dẫn thoát thư mục, đổi tên, sửa sau kiểm thử và một trường hợp hợp lệ. Phân biệt shell, MCP và Git.

## US2 (P1) Điều hướng vệ tinh

- FR-003 Nền phải phủ đủ hai mép khi xoay và nghiêng, giới hạn ô theo vùng thấy được, giữ ảnh đã tải khi đổi mức zoom cùng nguồn.
- SC-002 Đo sáu điểm ở góc 89,4° và nghiêng 20°. Khi hoãn ảnh mới ở cả hai chiều zoom, ảnh cũ vẫn gắn đúng bản đồ. Thử lỗi một ô và lỗi toàn vùng.

## US3 (P2) Bố cục và lớp

- FR-004 Nhấp đúp mở hộp thuộc tính lớp, bánh răng mở kiểu nhanh, tách thuộc tính đối tượng. Hỗ trợ lọc, nhãn và chỉnh nhiều lớp.
- FR-005 Giữ Space để kéo, ẩn số hóa ngoài phiên vẽ trừ khi mở tay, kéo nhóm công cụ giữa hai hàng.
- SC-003 Kiểm tra Áp dụng, Hủy, đóng và mở lại, tải lại bố cục và dữ liệu sau khi lưu trên PostGIS dev.

## US4 (P2) Tọa độ và đối chiếu

- FR-006 Tách hệ tọa độ khỏi DMS, tìm mã EPSG và múi theo tỉnh. Chỉ đổi số hiển thị.
- FR-007 Đối chiếu các lệnh cũ và các lỗi quan sát được. Nêu phần chưa kiểm chứng.
- SC-004 Thử thay đổi hệ hiển thị không đổi tâm, cảnh báo ngoài múi, kiểm kê đủ ID tĩnh. Không suy ra tương đương từ số tệp.
