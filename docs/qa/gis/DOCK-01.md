# DOCK-01 · Kích thước các cạnh

Result: PASS
Commit: 62eb19f9f38013ca30360e028ff8dd399901b493
Fixture: e2e/parity/DOCK-01.mjs trên i7 với Chromium 141, lớp Điểm khảo sát, F6, AI, Kiểu lớp. Kéo cột trái rồi thử hai độ phân giải và ba bảng màu. Kiểm phím và chuột qua DOCK-07 và STYLE-01.
Role: Thành viên quản trị mô phỏng. Thu hồi quyền đọc khi cửa sổ tổng quan đang mở. Cửa sổ phụ chỉ đọc.
Reference: OpenVietGis 0c49d37605ae85cf94e8fbc891e78a1c77313043, dock-sizing.ts, splitter-lifecycle.ts và DesktopDetachedEntry.tsx. Đối chiếu hành vi cố định cạnh, không sao chép chiều rộng mặc định.
QGIS: Desktop 3.44.16-Solothurn với scripts/check-gis-desktop.py. Mở và đóng Layer Styling 10 lần. Nhấp đúp mở QgsVectorLayerProperties. Alt+Enter tại cây không mở hộp thoại trong lần thử QTest. Web bổ sung phím này cho cùng hộp thoại.
Metrics: 21 lần đo QGIS đều 294 px. Chromium 60 lần đóng ở 236 CSS px, độ lệch x, y, rộng, cao lớn nhất 0 px cho cả bốn vùng so với mức cho phép 1 px. Qua F5, Esc khi kéo và các phím thay kích thước.
Failures: Mất quyền đóng PiP thật. Phản hồi muộn sau khi rời dự án không được gắn cửa sổ. Không gửi ID, biểu mẫu hay lớp sang cửa sổ phụ. Chỉ xác nhận trên môi trường thử, chưa đo DPI màn hình vật lý.

Đối chiếu mốc OpenVietGis 0c49d376, tests/fixtures/legacy-qgis/evidence/manifest.json T019, apps/frontend/dock-sizing.test.mjs và packages/ui-react/src/workbench/dock-sizing.ts. Bản gốc ghi nhận thiếu kiểm tra thao tác kéo thực tế và QGIS chạy song song.

Ca e2e/parity/DOCK-01.mjs trên Chromium dùng dữ liệu mô phỏng. Kéo mép trái để phần lớp rộng 236 CSS px, bật đo rồi tắt, mở F6 dưới giữa và mở AI. Đo x, y, rộng, cao của trình duyệt, lớp, bản đồ và bảng sau mỗi lần đóng kiểu lớp bên phải. Kiểm tra lại cột trái và bảng sau khi tải lại.

| Kích thước | Tỷ lệ điểm ảnh mô phỏng | Số lần đóng | Lệch tối đa sau khi đóng |
|---|---|---|---|
| 1440 × 870 | 1,25 | 10 | 0 px |
| 1920 × 1080 | 1,5 | 10 | 0 px |

Đối chiếu thêm packages/ui-react/src/workbench/splitter.tsx và splitter-lifecycle.ts. Trên Framework 43ab09b, kéo từ 300 xuống 256 px rồi bấm Esc vẫn đổi cột. Bộ chia không có điểm dừng Tab.

Ca thứ hai kiểm đường chỉ khi kéo, phím Esc giữ kích thước và focus, mũi tên 20 px, Shift 5 px, Home, End, nhấp đúp, F5, cạnh trên và dưới. Đặt trái 295 px, phải 320 px, mở bảng cao 251 px rồi tải lại. Tăng cạnh phải tối đa và thu viewport về 1024 × 560. Giữ cột trái 295 px và đo khung bản đồ còn ít nhất 259 × 180 px, có thể kéo ngược bằng phím.

QGIS Desktop 3.44.16-Solothurn dưới Xvfb, cửa sổ 1440 × 900. Đo cột Layers trước và sau từng lần mở và đóng LayerStyling ở bên phải. Cả 21 lần đo đều là 294 px, lệch 0 px. So sánh độ lệch thay vì ép hai ứng dụng dùng cùng chiều rộng. Chưa kiểm màn hình vật lý khác DPI.

T157 · Đối chiếu thêm desktop/DesktopDetachedEntry.tsx ở 0c49d376. Tách trạng thái giới hạn tên, chế độ xem và trạng thái công việc. Mô phỏng cửa sổ chỉ đọc qua document riêng trong Chromium, đóng bằng lệnh, đổi dự án trong khi chờ và sau khi mở. Không tự mở cửa sổ, không lưu thông tin vào URL. Kiểm riêng hỗ trợ PiP của từng host. Khi không hỗ trợ, hiển thị trạng thái tại cửa sổ chính.

Chromium 141 trên i7, nguồn mô phỏng. Ca bổ sung yêu cầu PiP thật, kiểm tra đổi chế độ và đóng khi quyền đọc dự án bị thu hồi.

T172 · Trên 3759198ad4239326e3cbcc465c93a5e20a2afb5f, dùng Chromium 141 và tài khoản quản trị mô phỏng. Đổi màu qua bảng Màu chủ đề và kiểm tra trạng thái đã áp dụng. Bật AI và F6, kéo cột trái về 236 px. Với sáng mặc định, tối mặc định, sáng hồng phấn, thử mỗi màu ở 1440 × 870 (125%) và 1920 × 1080 (150%). Sau 10 lần đóng bên phải cho mỗi cặp, cả 60 lần có sai lệch lớn nhất 0 px trên Trình duyệt, Lớp, bản đồ và bảng. Phép so vị trí chưa xác nhận độ tương phản từng thành phần.

### T174 · Bộ đối chiếu mở rộng

Bổ sung kiểm độ lệch cột thật ở QGIS Desktop bằng assert, 21 lần đo gồm một mốc và mười lần mở đóng. Kiểm khung nổi trong DOCK-02.

c657b6c · Chạy cùng bảng phải, AI và bảng dưới, 60 lần đóng không lệch cột trái. 21 mốc đo của QGIS Desktop đều 294 px. Chưa xác minh giao tiếp cửa sổ phụ trên mọi host.
