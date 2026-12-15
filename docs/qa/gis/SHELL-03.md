# SHELL-03 · Tìm kiếm trong dự án

Result: DEV

Nguồn OpenVietGis 0c49d376 gồm apps/frontend/command-search.test.mjs, apps/frontend/src/navigation/locator.ts và packages/client-sdk/src/project-locator.ts. Trên Framework df6db6f, DI chưa mở đo khoảng cách, nhập xy trong Ctrl+K gây truy vấn tìm chứng từ.

Ca e2e/parity/SHELL-03.mjs dùng Chromium và dữ liệu giả. Kiểm tra lệnh có dấu và không dấu, bí danh tiếng Anh, mở nhanh liên tiếp, chuyển lớp, chọn đối tượng, ẩn lớp, loại tọa độ sai và đọc lại tâm sau khi nhập tọa độ. Không gọi /api/search. Kiểm tra đơn vị loại dữ liệu ngoài dự án, tổ chức, quyền và trường được phép.

Giới hạn hiện tại là các lớp đã nạp. Chỉ tìm đối tượng trong dữ liệu đang hiển thị theo bộ lọc bản đồ. Chưa có truy vấn toàn dự án trên máy chủ kèm kiểm tra phiên bản nguồn như ProjectLocatorHit, chưa kiểm đủ mọi bí danh hoặc đối chiếu trực tiếp với QGIS 3.44.

T150 Kiểm tra PLUGIN, SURVEY, PLOT và LA. Ca SHELL-01 kiểm quyền EXPORT. MODELER ở PROC-06. UNDO và REDO ở EDIT-02. Còn thiếu tìm kiếm lớp chưa tải và một số bí danh.

T152 Kiểm Ctrl+K sau F5 bằng tên riêng không dấu và tên gốc, trùng tên, chọn theo ID và loại tên riêng của lớp bị thu quyền. Chỉ tra cứu dữ liệu đã nạp.

T153 LOCATOR theo yêu cầu gửi tìm kiếm tới dự án hiện tại. Kiểm chủ tài khoản, phiên bản, lớp mất quyền, kết quả cũ về sau, giới hạn và hủy. Lệnh Đến vị trí dùng hình gốc để đặt khung và giữ lớp đang ẩn. Không tự đổi lựa chọn. Phạm vi máy chủ theo danh mục và reference_features được phép truy cập.
