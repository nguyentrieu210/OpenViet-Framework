# DOCK-01 · Kích thước các cạnh

Result: DEV

Đối chiếu mốc OpenVietGis 0c49d376, tests/fixtures/legacy-qgis/evidence/manifest.json T019, apps/frontend/dock-sizing.test.mjs và packages/ui-react/src/workbench/dock-sizing.ts. Bản gốc ghi nhận thiếu kiểm tra thao tác kéo thực tế và QGIS chạy song song.

Ca e2e/parity/DOCK-01.mjs trên Chromium dùng dữ liệu mô phỏng. Kéo mép trái để phần lớp rộng 236 CSS px, bật đo rồi tắt, mở F6 dưới giữa và mở AI. Đo x, y, rộng, cao của trình duyệt, lớp, bản đồ và bảng sau mỗi lần đóng kiểu lớp bên phải. Kiểm tra lại cột trái và bảng sau khi tải lại.

| Kích thước | Tỷ lệ điểm ảnh mô phỏng | Số lần đóng | Lệch tối đa sau khi đóng |
|---|---|---|---|
| 1440 × 870 | 1,25 | 10 | 0 px |
| 1920 × 1080 | 1,5 | 10 | 0 px |

Chưa kiểm hủy kéo bằng Escape, chỉnh bộ chia bằng phím như bản cũ, màn hình vật lý khác DPI hoặc đối chiếu trực tiếp với QGIS 3.44.
