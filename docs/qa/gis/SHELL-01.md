# SHELL-01 · Một lệnh trên các bề mặt GIS

Result: DEV

Đối chiếu mã nguồn OpenVietGis 0c49d376, apps/frontend/src/CoreCommandBar.tsx và tests/fixtures/legacy-qgis/evidence/manifest.json. Trên Framework df6db6f, thanh công cụ và menu chưa có định danh chung, Ctrl+K không tìm thấy NEWLAYER.

Ca e2e/parity/SHELL-01.mjs trên Chromium desktop dùng dịch vụ giả. Nút và menu Lớp mới có cùng ID gis:layer.manage. Menu và NEWLAYER mở hộp thoại. Nạp lại phiên chỉ đọc khóa nút và menu, bỏ gợi ý tạo lớp và vẽ, vẫn cho tìm bảng thuộc tính. Không ghi dữ liệu. Kiểm tra bổ sung trong gis-commands.test.mjs loại lệnh cũ khi đổi workspace.

Còn thiếu đối chiếu trực tiếp với QGIS 3.44, đổi quyền giữa phiên trên PostGIS thật, các lệnh chưa có ở bản web và ma trận đầy đủ theo từng vai trò. Không coi ca này là chứng nhận toàn bộ 65 ID.

T150 Đối chiếu EXPORT trên menu lớp, thanh công cụ, menu chuột phải và ô tìm lệnh sau khi mất quyền. Kiểm thêm mã MODELER ở PROC-06.

T176 · Menu Xem ở cây thử 75e838569e497e5f0937317d23acbadca33aadf6 tràn sau khi thêm hai lệnh đo. Giảm phần trừ chiều cao từ 140 còn 110 px. Giữ nguyên cỡ hàng và cả 8 nhóm trình đơn. Kiểm lại bằng spatial-tools.local ở 1440 × 790 và 1100 × 790.
