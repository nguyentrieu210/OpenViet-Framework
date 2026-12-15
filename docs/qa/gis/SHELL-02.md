# SHELL-02 · Sắp xếp thanh công cụ

Result: DEV

Đối chiếu OpenVietGis 0c49d376, apps/frontend/src/QgisWorkspace.tsx, packages/ui-react/src/toolbar/dockable.tsx và manifest T010. Trên Framework 2bd0d82, Enter chưa tách nhóm và chuyển nhóm Góc nhìn xuống hàng hai làm mất khả năng quay lại góc nhìn trước.

Ca e2e/parity/SHELL-02.mjs trên Chromium chuyển tám nhóm qua hai hàng bằng phím, kiểm focus, giữ lịch sử zoom, dùng Enter và Space để tách và gắn, di chuyển thanh nổi bằng phím và chuột, đổi cỡ, kéo cụm giữa hai hàng và lên bản đồ. Ẩn hàng, tải lại, gắn lại và đặt lại. Kiểm thu hẹp khi mở AI ở 1100 px và cuộn hàng bị tràn. Ca gis-layout-profiles.test.mjs loại nhóm trùng, mã lạ và vị trí không hợp lệ.

Chưa so trực tiếp với QGIS 3.44 hoặc kiểm mọi tổ hợp màn hình và hồ sơ. Thanh lưu theo tài khoản và dự án trong trình duyệt.
