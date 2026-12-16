# SHELL-02 · Sắp xếp thanh công cụ

Result: DEV

Đối chiếu OpenVietGis 0c49d376, apps/frontend/src/QgisWorkspace.tsx, packages/ui-react/src/toolbar/dockable.tsx và manifest T010. Trên Framework 2bd0d82, Enter chưa tách nhóm và chuyển nhóm Góc nhìn xuống hàng hai làm mất khả năng quay lại góc nhìn trước.

Ca e2e/parity/SHELL-02.mjs trên Chromium chuyển tám nhóm qua hai hàng bằng phím, kiểm focus, giữ lịch sử zoom, dùng Enter và Space để tách và gắn, di chuyển thanh nổi bằng phím và chuột, đổi cỡ, kéo cụm giữa hai hàng và lên bản đồ. Ẩn hàng, tải lại, gắn lại và đặt lại. Kiểm thu hẹp khi mở AI ở 1100 px và cuộn hàng bị tràn. Ca gis-layout-profiles.test.mjs loại nhóm trùng, mã lạ và vị trí không hợp lệ.

Chưa kiểm mọi tổ hợp màn hình và hồ sơ. Thanh lưu theo tài khoản và dự án trong trình duyệt.

T159 · Trong QGIS Desktop 3.44, kiểm thanh điều hướng có thể di chuyển, chuyển thành hàng riêng bằng QMainWindow, lưu bố cục, ẩn, phục hồi hàng vừa lưu và khôi phục bố cục gốc. Tách hành vi này khỏi thử kéo chuột và F5 trên Chromium. Chưa đo kéo bằng chuột trên hai màn hình vật lý.

Mốc be142eca398d048683a65ca708b04f83993db7cd, QGIS Desktop 3.44.16, 1440 × 900, Xvfb. Thanh mMapNavToolBar ở vùng trên (Qt 4) khôi phục đúng trạng thái sau khi thêm ngắt hàng và ẩn. Khôi phục được trạng thái gốc. Thao tác qua Qt, chưa so kéo chuột native. T160 bổ sung đo góc cố định của thanh nổi trên Chromium, giới hạn sai lệch 1 CSS px khi tăng 17 px, kéo, hủy hoặc F5. Đối chiếu nút gắn lại khi hàng đích đã ẩn.
