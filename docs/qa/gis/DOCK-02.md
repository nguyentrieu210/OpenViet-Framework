# DOCK-02 · Ghép tab, cửa sổ nổi và hồ sơ bố cục

Result: PASS
Commit: 62eb19f9f38013ca30360e028ff8dd399901b493
Fixture: e2e/parity/DOCK-02.mjs, Chromium 141 i7. Ghép Trình duyệt với Lớp, tách, kéo, F5, nhập xuất hồ sơ, ba bố cục dựng sẵn, hai thứ tự tách, hai màn hình ảo.
Role: Quản trị viên mô phỏng có quyền đọc dự án, thu hồi rồi cấp lại. Quyền quản lý cửa sổ chỉ cho phép ở ngữ cảnh thử hai màn hình.
Reference: OpenVietGis 0c49d37605ae85cf94e8fbc891e78a1c77313043, dock-drag.test.ts, chrome-preferences.ts và DesktopDisplayControl.tsx.
QGIS: Desktop 3.44.16-Solothurn, scripts/check-gis-desktop.py ghép, tách Browser, khôi phục nhóm rồi khôi phục cửa sổ tại (340, 180, 350, 320).
Metrics: Sáu ca Chromium. Bảo toàn bản đồ, vùng chọn và hồ sơ cá nhân. Sau thu nhỏ 1024 × 560 và cấp quyền lại, cả hai thứ tự đều gắn lại được. Cửa sổ 1280 × 800 di chuyển tới x=1920 rồi về x=0, khớp tọa độ CDP và getScreenDetails.
Failures: Kiểm quyền bị từ chối, thiếu API, rút đích ngay trong click, đích bị trình duyệt bỏ qua và thu quyền lúc kéo. Không báo thành công khi chưa xác định đúng màn hình. Chưa xác minh ngoài Chromium hoặc trên nhiều màn hình vật lý.

Nguồn đối chiếu OpenVietGis 0c49d376, apps/frontend/src/dock-drag.test.ts, packages/ui-react/src/workbench/splitter.tsx và dock-sizing.ts. Trên Framework 43ab09b, tách Lớp ở 1440 × 900 rồi thu về 1024 × 560 làm cửa sổ cao 583 px nằm tại y=223 trong khi đáy vùng làm việc tại 560. Tách Trình duyệt sau khi ghép tab còn tạo cửa sổ cao 757 px cách đỉnh 80 px ngay trên màn hình lớn.

Ca e2e/parity/DOCK-02.mjs chạy trên Chromium với tài khoản quản trị và dữ liệu mô phỏng. Kéo Trình duyệt vào giữa Lớp, tải lại, tách tab, kéo cạnh cửa sổ nổi, lưu, đổi tên và xuất bố cục. Thu màn hình, kiểm cả bốn cạnh và nút gắn lại. Sau F5, gắn lại, nhập bố cục đã xuất, áp dụng và đặt lại mặc định rồi mở lại bản đã đặt tên. Thử thêm mất quyền, nguồn ảnh và dữ liệu dự án ở các bộ tích hợp riêng.

Số đo ở 1024 × 560 trên i7 sau khi kéo cạnh cửa sổ nổi là x=192, y=143, rộng 363 px, cao 417 px, đáy tại 560. Giới hạn kích thước theo vùng Dockview hiện tại. Hồ sơ bố cục nằm trong trình duyệt theo dự án và tài khoản. Cần đối chiếu trực tiếp với QGIS 3.44, thêm ca tổ hợp nhiều nhóm nổi lồng nhau và thao tác khi mất quyền giữa lúc kéo.
Mã cũ packages/ui-react/src/workbench/chrome-preferences.ts có ba mẫu QGIS, map, analysis. Framework 43ab09b chỉ có bố cục tự lưu và đặt lại. Ca thứ hai đổi qua ba mẫu tích hợp trên cùng một điểm. Mẫu QGIS đặt Trình duyệt và Lớp bên trái, Chú giải chung tab với Lớp, bảng dưới bản đồ. Bản đồ giữ lớp bên trái và biểu tượng nhỏ. Phân tích đưa Thuộc tính và Trình duyệt về nhóm trái, lớp và bảng sang phải. Lựa chọn, tâm 108.438000, 11.942000 và tỷ lệ 1∶3698 giữ nguyên khi đổi mẫu trên fixture. Sau F5 khôi phục vị trí khung và mở được bố cục cá nhân. Ở lần đo thăm dò, camera chưa lưu trở về tâm dự án 108.441500, 11.940500 sau F5. Cần đối chiếu SHELL-07 riêng cho camera và khôi phục công cụ.

T157 · So với desktop/DesktopDisplayControl.tsx ở 0c49d376. Chọn màn hình theo thao tác, thoát bằng Esc. Ca Chromium mô phỏng danh sách và từ chối quyền, đích bị tháo, bỏ qua đích, chuyển thành công và giữ camera. Dùng API toàn màn hình thật. Chưa chứng minh trên nhiều màn hình vật lý, không di chuyển cửa sổ hệ điều hành khi thoát toàn màn hình.

Ca bổ sung tạo hai màn hình ảo 1920 × 1080 và 1600 × 900. Dùng cửa sổ được phép di chuyển do bộ thử tạo, đọc vị trí qua Browser.getWindowForTarget và getScreenDetails sau mỗi lần di chuyển. Trong Chromium headless, khi yêu cầu toàn màn hình bị bỏ qua đích, GIS thoát toàn màn hình và báo chưa xác nhận được. Không khẳng định chuyển toàn màn hình giữa hai màn hình vật lý.

T166 · Khi danh sách cập nhật sớm, nút màn hình 1920 có thể biến mất trước lúc nhấp. Ca thử rút đích tại sự kiện click trước trình xử lý của ứng dụng, kiểm tra thông báo thay đổi, số yêu cầu toàn màn hình vẫn là 0 và khả năng kết nối lại. Giữ nguyên kiểm tra hai màn hình ảo.

### T174 · Bộ đối chiếu mở rộng

Ở 230add5, khi hai bảng tách liên tiếp, cùng x=112 và y=80 có thể làm mất thanh tiêu đề dưới. Kiểm cả hai thứ tự, không đổi tọa độ nút gắn bảng đầu, thử bấm nút không bị che ở 1440 × 900, F5 và 1024 × 560. Rút dự án trong lúc kéo, cấp lại project.read và gắn cả hai bảng. So hành vi ghép, tách, phục hồi nhóm qua QMainWindow.saveState và restoreState trên Qt trong QGIS Desktop tạm, độc lập với phân quyền web.

Cây thử 75e838569e497e5f0937317d23acbadca33aadf6. QGIS 3.44.16 khôi phục Browser với hình chữ nhật (340,180,350,320). Khung web mở lần lượt cho nút gắn ở x=269 và 579 px, đảo thứ tự cho x=268 và 580 px. Cả hai thứ tự qua thử mất quyền khi thu khung.

c657b6c · QGIS Desktop 3.44.16 và Chromium 141 trên i7 xác nhận phục hồi ghép và tách. Hai thứ tự thử gắn lại sau F5, thu nhỏ và rút quyền đều đạt. Kiểm tra này chưa bao phủ phần cứng nhiều màn hình.
