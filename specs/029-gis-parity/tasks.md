# Công việc đối chiếu SPEC 029

## Khởi tạo
- [x] T001 FR-001 Ghim nguồn trong `specs/029-gis-parity/spec.md` `specs/029-gis-parity/plan.md` `specs/029-gis-parity/tasks.md` và `specs/README.md`. | check: prerequisites

## Điều kiện chung
- [x] T002 FR-001 Gắn mã với nguồn tại `docs/gis-command-audit.md`, kiểm độ phủ tại `scripts/verify-gis-parity.mjs`. | check: verify-gis-parity

## US1 · Khung ứng dụng và điều hướng

Phân quyền đọc và ghi ở hai dự án. Thử menu, phím và bảng lệnh khi dự án đang tải, rỗng, có dữ liệu và vừa mất quyền.

- [ ] T003 [US1] FR-001 SHELL-01 Đối chiếu dùng cùng một mã lệnh từ menu, toolbar và tìm kiếm. Đặt ca chạy tại `e2e/parity/SHELL-01.mjs` và kết quả tại `docs/qa/gis/SHELL-01.md`. | check: SHELL-01
- [ ] T004 [US1] FR-002 SHELL-02 Đối chiếu kéo từng cụm giữa hai hàng, tắt một hàng, F5 và đặt lại. Đặt ca chạy tại `e2e/parity/SHELL-02.mjs` và kết quả tại `docs/qa/gis/SHELL-02.md`. | check: SHELL-02
- [ ] T005 [US1] FR-003 SHELL-03 Đối chiếu ctrl+K tìm tên có dấu, tiếng Anh, bí danh, lớp, đối tượng và tọa độ. Đặt ca chạy tại `e2e/parity/SHELL-03.mjs` và kết quả tại `docs/qa/gis/SHELL-03.md`. | check: SHELL-03
- [ ] T006 [US1] FR-004 SHELL-04 Đối chiếu đổi con trỏ, tâm, phạm vi, EPSG, DMS, tỷ lệ, phóng đại %, góc và Render. Đặt ca chạy tại `e2e/parity/SHELL-04.mjs` và kết quả tại `docs/qa/gis/SHELL-04.md`. | check: SHELL-04
- [ ] T007 [US1] FR-005 SHELL-05 Đối chiếu hai tài khoản có cấu hình phím, màu và thanh riêng. Đặt ca chạy tại `e2e/parity/SHELL-05.mjs` và kết quả tại `docs/qa/gis/SHELL-05.md`. | check: SHELL-05
- [ ] T008 [US1] FR-006 SHELL-06 Đối chiếu f7, F8 và toàn màn hình chỉ ẩn phần đã chọn. Đặt ca chạy tại `e2e/parity/SHELL-06.mjs` và kết quả tại `docs/qa/gis/SHELL-06.md`. | check: SHELL-06
- [ ] T009 [US1] FR-007 SHELL-07 Đối chiếu mở, tạo, đóng, F5 và khôi phục dự án có camera, công cụ và quyền hiện hành. Đặt ca chạy tại `e2e/parity/SHELL-07.mjs` và kết quả tại `docs/qa/gis/SHELL-07.md`. | check: SHELL-07
- [ ] T010 [US1] FR-008 SHELL-08 Đối chiếu thử dự án rỗng, mất mạng, hết phiên và thu hồi quyền. Đặt ca chạy tại `e2e/parity/SHELL-08.mjs` và kết quả tại `docs/qa/gis/SHELL-08.md`. | check: SHELL-08

## US2 · Dockview, Browser và cây lớp

Mở ở 1440×870 và 1920×1080, kéo trái về 236 px, bật AI, thay DPI rồi đóng phải. Đo từng cạnh và focus trước, sau và sau F5.

- [ ] T011 [US2] FR-009 DOCK-01 Đối chiếu trình duyệt trên trái, Lớp dưới trái, số hóa theo ngữ cảnh, bảng dưới giữa, kiểu hoặc chi tiết bên phải. Đặt ca chạy tại `e2e/parity/DOCK-01.mjs` và kết quả tại `docs/qa/gis/DOCK-01.md`. | check: DOCK-01
- [ ] T012 [US2] FR-010 DOCK-02 Đối chiếu ghép tab, tách nổi, kéo cạnh, đặt tên, nhập, xuất, đổi và đặt lại. Đặt ca chạy tại `e2e/parity/DOCK-02.mjs` và kết quả tại `docs/qa/gis/DOCK-02.md`. | check: DOCK-02
- [ ] T013 [US2] FR-011 DOCK-03 Đối chiếu duyệt theo quyền, lọc, xem metadata, kéo lớp từ Browser vào canvas. Đặt ca chạy tại `e2e/parity/DOCK-03.mjs` và kết quả tại `docs/qa/gis/DOCK-03.md`. | check: DOCK-03
- [ ] T014 [US2] FR-012 DOCK-04 Đối chiếu trình quản lý nguồn mở kết nối, chọn lớp và CRS, xem trước, theo dõi nạp. Đặt ca chạy tại `e2e/parity/DOCK-04.mjs` và kết quả tại `docs/qa/gis/DOCK-04.md`. | check: DOCK-04
- [ ] T015 [US2] FR-013 DOCK-05 Đối chiếu nhóm ba cấp, trạng thái chọn một phần, kéo nhiều lớp, đổi tên nhóm cha. Đặt ca chạy tại `e2e/parity/DOCK-05.mjs` và kết quả tại `docs/qa/gis/DOCK-05.md`. | check: DOCK-05
- [ ] T016 [US2] FR-014 DOCK-06 Đối chiếu ctrl, Shift, Shift+F10, F2 và menu chuột phải tác động đúng tập chọn, kể cả khi lọc và thu nhóm. Đặt ca chạy tại `e2e/parity/DOCK-06.mjs` và kết quả tại `docs/qa/gis/DOCK-06.md`. | check: DOCK-06
- [ ] T017 [US2] FR-015 DOCK-07 Đối chiếu chú giải theo màu, ký hiệu và tỷ lệ. Đặt ca chạy tại `e2e/parity/DOCK-07.mjs` và kết quả tại `docs/qa/gis/DOCK-07.md`. | check: DOCK-07
- [ ] T018 [US2] FR-016 DOCK-08 Đối chiếu lưu hai chủ đề, áp dụng độc lập từng cửa sổ, nhóm độc quyền chỉ hiện một lớp. Đặt ca chạy tại `e2e/parity/DOCK-08.mjs` và kết quả tại `docs/qa/gis/DOCK-08.md`. | check: DOCK-08
- [ ] T019 [US2] FR-017 DOCK-09 Đối chiếu tách thứ tự vẽ khỏi cây và đồng bộ từng phần camera. Đặt ca chạy tại `e2e/parity/DOCK-09.mjs` và kết quả tại `docs/qa/gis/DOCK-09.md`. | check: DOCK-09
- [ ] T020 [US2] FR-018 DOCK-10 Đối chiếu phân biệt gỡ lớp khỏi dự án và xóa nguồn. Đặt ca chạy tại `e2e/parity/DOCK-10.mjs` và kết quả tại `docs/qa/gis/DOCK-10.md`. | check: DOCK-10

## US3 · Ký hiệu, nhãn và thuộc tính lớp

Hai lớp cùng tên, khác ID. Điểm trùng, đường gấp và đa giác có lỗ. Trường rỗng, số 0, null và tiếng Việt. So ảnh 1× và 2×.

- [ ] T021 [US3] FR-019 STYLE-01 Đối chiếu bấm đơn chọn, đúp hoặc Alt+Enter mở dialog bảy mục. Đặt ca chạy tại `e2e/parity/STYLE-01.mjs` và kết quả tại `docs/qa/gis/STYLE-01.md`. | check: STYLE-01
- [ ] T022 [US3] FR-020 STYLE-02 Đối chiếu thử biểu tượng đơn, phân loại có null và chia khoảng ở điểm biên. Đặt ca chạy tại `e2e/parity/STYLE-02.mjs` và kết quả tại `docs/qa/gis/STYLE-02.md`. | check: STYLE-02
- [ ] T023 [US3] FR-021 STYLE-03 Đối chiếu hai quy tắc giao nhau và ký hiệu nhiều lớp theo thuộc tính. Đặt ca chạy tại `e2e/parity/STYLE-03.mjs` và kết quả tại `docs/qa/gis/STYLE-03.md`. | check: STYLE-03
- [ ] T024 [US3] FR-022 STYLE-04 Đối chiếu nhãn điểm, đường, vùng có lỗ. Đặt ca chạy tại `e2e/parity/STYLE-04.mjs` và kết quả tại `docs/qa/gis/STYLE-04.md`. | check: STYLE-04
- [ ] T025 [US3] FR-023 STYLE-05 Đối chiếu dùng chung bộ dựng biểu thức có kiểu. Đặt ca chạy tại `e2e/parity/STYLE-05.mjs` và kết quả tại `docs/qa/gis/STYLE-05.md`. | check: STYLE-05
- [ ] T026 [US3] FR-024 STYLE-06 Đối chiếu nhập rồi xuất QML, SLD và mẫu dùng lại. Đặt ca chạy tại `e2e/parity/STYLE-06.mjs` và kết quả tại `docs/qa/gis/STYLE-06.md`. | check: STYLE-06
- [ ] T027 [US3] FR-025 STYLE-07 Đối chiếu join một-nhiều, biểu mẫu quan hệ và trường bắt buộc phải áp dụng khi sửa từ bảng lẫn bản đồ. Đặt ca chạy tại `e2e/parity/STYLE-07.mjs` và kết quả tại `docs/qa/gis/STYLE-07.md`. | check: STYLE-07
- [ ] T028 [US3] FR-026 STYLE-08 Đối chiếu xem mô tả, nguồn, biểu đồ, tooltip và hành động. Đặt ca chạy tại `e2e/parity/STYLE-08.mjs` và kết quả tại `docs/qa/gis/STYLE-08.md`. | check: STYLE-08
- [ ] T029 [US3] FR-027 STYLE-09 Đối chiếu bánh răng chỉ mở Kiểu lớp bên phải. Đặt ca chạy tại `e2e/parity/STYLE-09.mjs` và kết quả tại `docs/qa/gis/STYLE-09.md`. | check: STYLE-09

## US4 · Bảng thuộc tính và truy vấn

Nguồn lớn hơn ba trang có ID trùng tên, giá trị null, ngày sát nửa đêm và một trường bị giới hạn. So kết quả với truy vấn tham chiếu được cấp quyền.

- [ ] T030 [US4] FR-028 TABLE-01 Đối chiếu chọn trên bản đồ rồi chuyển trang bảng và quay lại, giữ đúng ID theo lớp và phiên bản, bỏ chọn ở một nơi cập nhật nơi kia. Đặt ca chạy tại `e2e/parity/TABLE-01.mjs` và kết quả tại `docs/qa/gis/TABLE-01.md`. | check: TABLE-01
- [ ] T031 [US4] FR-029 TABLE-02 Đối chiếu tìm bản ghi chỉ có ở trang cuối. Đặt ca chạy tại `e2e/parity/TABLE-02.mjs` và kết quả tại `docs/qa/gis/TABLE-02.md`. | check: TABLE-02
- [ ] T032 [US4] FR-030 TABLE-03 Đối chiếu thử thêm, trừ, giao, đảo chọn theo hình, biểu thức và vị trí, kể cả trường hợp rỗng. Đặt ca chạy tại `e2e/parity/TABLE-03.mjs` và kết quả tại `docs/qa/gis/TABLE-03.md`. | check: TABLE-03
- [ ] T033 [US4] FR-031 TABLE-04 Đối chiếu đổi bảng sang biểu mẫu theo schema. Đặt ca chạy tại `e2e/parity/TABLE-04.mjs` và kết quả tại `docs/qa/gis/TABLE-04.md`. | check: TABLE-04
- [ ] T034 [US4] FR-032 TABLE-05 Đối chiếu sửa ô và sửa nhiều dòng. Đặt ca chạy tại `e2e/parity/TABLE-05.mjs` và kết quả tại `docs/qa/gis/TABLE-05.md`. | check: TABLE-05
- [ ] T035 [US4] FR-033 TABLE-06 Đối chiếu công thức xem trước, trường mới và trường ảo. Đặt ca chạy tại `e2e/parity/TABLE-06.mjs` và kết quả tại `docs/qa/gis/TABLE-06.md`. | check: TABLE-06
- [ ] T036 [US4] FR-034 TABLE-07 Đối chiếu sao chép, dán và xuất tập chọn, nhớ độ rộng, cột ẩn và thứ tự theo người dùng. Đặt ca chạy tại `e2e/parity/TABLE-07.mjs` và kết quả tại `docs/qa/gis/TABLE-07.md`. | check: TABLE-07
- [ ] T037 [US4] FR-035 TABLE-08 Đối chiếu nhận diện đối tượng chồng ở ba lớp. Đặt ca chạy tại `e2e/parity/TABLE-08.mjs` và kết quả tại `docs/qa/gis/TABLE-08.md`. | check: TABLE-08

## US5 · Tương tác, số hóa và lịch sử

Hai người sửa hai đa giác chung cạnh và một đối tượng có lỗ. Chặn một phản hồi ghi thành công rồi kết nối lại. So hình theo ID và phiên bản.

- [ ] T038 [US5] FR-036 EDIT-01 Đối chiếu kéo, lăn, zoom khung, vừa lớp, vừa tập chọn, lùi và tiến. Đặt ca chạy tại `e2e/parity/EDIT-01.mjs` và kết quả tại `docs/qa/gis/EDIT-01.md`. | check: EDIT-01
- [ ] T039 [US5] FR-037 EDIT-02 Đối chiếu vẽ điểm, đường và vùng. Đặt ca chạy tại `e2e/parity/EDIT-02.mjs` và kết quả tại `docs/qa/gis/EDIT-02.md`. | check: EDIT-02
- [ ] T040 [US5] FR-038 EDIT-03 Đối chiếu bật sửa, tạo nháp, chuyển dự án, lưu hoặc hủy. Đặt ca chạy tại `e2e/parity/EDIT-03.mjs` và kết quả tại `docs/qa/gis/EDIT-03.md`. | check: EDIT-03
- [ ] T041 [US5] FR-039 EDIT-04 Đối chiếu bắt dính đỉnh, cạnh, giao điểm, trung điểm và nét đang vẽ. Đặt ca chạy tại `e2e/parity/EDIT-04.mjs` và kết quả tại `docs/qa/gis/EDIT-04.md`. | check: EDIT-04
- [ ] T042 [US5] FR-040 EDIT-05 Đối chiếu phát hiện tự cắt, chồng, khe hở, đầu treo và biên chung. Đặt ca chạy tại `e2e/parity/EDIT-05.mjs` và kết quả tại `docs/qa/gis/EDIT-05.md`. | check: EDIT-05
- [ ] T043 [US5] FR-041 EDIT-06 Đối chiếu chia, ghép, sửa vòng trong, đa phần và xóa tập chọn. Đặt ca chạy tại `e2e/parity/EDIT-06.mjs` và kết quả tại `docs/qa/gis/EDIT-06.md`. | check: EDIT-06
- [ ] T044 [US5] FR-042 EDIT-07 Đối chiếu khóa XY, tọa độ tương đối, góc, dài, song song, vuông góc và đường dựng. Đặt ca chạy tại `e2e/parity/EDIT-07.mjs` và kết quả tại `docs/qa/gis/EDIT-07.md`. | check: EDIT-07
- [ ] T045 [US5] FR-043 EDIT-08 Đối chiếu hai phiên sửa cùng phiên bản. Đặt ca chạy tại `e2e/parity/EDIT-08.mjs` và kết quả tại `docs/qa/gis/EDIT-08.md`. | check: EDIT-08
- [ ] T046 [US5] FR-044 EDIT-09 Đối chiếu so chiều dài, diện tích và phương vị với hình chuẩn QGIS cùng ellipsoid, đơn vị, CRS và chế độ phẳng hay trắc địa. Đặt ca chạy tại `e2e/parity/EDIT-09.mjs` và kết quả tại `docs/qa/gis/EDIT-09.md`. | check: EDIT-09

## US6 · Xử lý không gian và raster

Điểm đồng vị, đoạn tự cắt, vùng rỗng, DEM dốc đều và lưới NoData. Mỗi thuật toán có ca thành công, sai đầu vào và hủy. So kết quả số với chuẩn đã ghim.

- [ ] T047 [US6] FR-045 PROC-01 Đối chiếu tìm thuật toán và nhà cung cấp theo quyền, lưu yêu thích, xem gần đây và trợ giúp. Đặt ca chạy tại `e2e/parity/PROC-01.mjs` và kết quả tại `docs/qa/gis/PROC-01.md`. | check: PROC-01
- [ ] T048 [US6] FR-046 PROC-02 Đối chiếu kiểm kiểu nguồn, CRS, phạm vi, tên đầu ra, xem trước và chạy lại. Đặt ca chạy tại `e2e/parity/PROC-02.mjs` và kết quả tại `docs/qa/gis/PROC-02.md`. | check: PROC-02
- [ ] T049 [US6] FR-047 PROC-03 Đối chiếu thử mọi bí danh được gắn trên bộ điểm, đường, vùng, lỗ và hình rỗng. Đặt ca chạy tại `e2e/parity/PROC-03.mjs` và kết quả tại `docs/qa/gis/PROC-03.md`. | check: PROC-03
- [ ] T050 [US6] FR-048 PROC-04 Đối chiếu giao tác vụ có ID. Đặt ca chạy tại `e2e/parity/PROC-04.mjs` và kết quả tại `docs/qa/gis/PROC-04.md`. | check: PROC-04
- [ ] T051 [US6] FR-049 PROC-05 Đối chiếu chạy lô ba nguồn, một lỗi. Đặt ca chạy tại `e2e/parity/PROC-05.mjs` và kết quả tại `docs/qa/gis/PROC-05.md`. | check: PROC-05
- [ ] T052 [US6] FR-050 PROC-06 Đối chiếu dựng sơ đồ có nhánh và tham số, từ chối vòng lặp, lưu phiên bản và chạy sau khi mở lại. Đặt ca chạy tại `e2e/parity/PROC-06.mjs` và kết quả tại `docs/qa/gis/PROC-06.md`. | check: PROC-06
- [ ] T053 [US6] FR-051 PROC-07 Đối chiếu nạp raster nhiều băng, đọc metadata, chọn RGB, palette, min/max và NoData. Đặt ca chạy tại `e2e/parity/PROC-07.mjs` và kết quả tại `docs/qa/gis/PROC-07.md`. | check: PROC-07
- [ ] T054 [US6] FR-052 PROC-08 Đối chiếu kiểm từng phép tính raster và địa hình bằng lưới có NoData, lỗ, biên và khác độ phân giải. Đặt ca chạy tại `e2e/parity/PROC-08.mjs` và kết quả tại `docs/qa/gis/PROC-08.md`. | check: PROC-08
- [ ] T055 [US6] FR-053 PROC-09 Đối chiếu nắn ảnh và vector bằng điểm khống chế. Đặt ca chạy tại `e2e/parity/PROC-09.mjs` và kết quả tại `docs/qa/gis/PROC-09.md`. | check: PROC-09
- [ ] T056 [US6] FR-054 PROC-10 Đối chiếu phát chuỗi theo UTC và múi hiển thị, đổi tốc độ và xuất khung. Đặt ca chạy tại `e2e/parity/PROC-10.mjs` và kết quả tại `docs/qa/gis/PROC-10.md`. | check: PROC-10

## US7 · Bố cục in, nhập xuất và trao đổi

Hồ sơ có dấu, tỷ lệ 1/1000, A4 dọc và A3 ngang, hai lớp khác CRS, hai trang atlas. Mở bản xuất trong trình đọc độc lập và đo kích thước vật lý.

- [ ] T057 [US7] FR-055 OUTPUT-01 Đối chiếu quản lý nhiều bố cục, trang và khung bản đồ độc lập. Đặt ca chạy tại `e2e/parity/OUTPUT-01.mjs` và kết quả tại `docs/qa/gis/OUTPUT-01.md`. | check: OUTPUT-01
- [ ] T058 [US7] FR-056 OUTPUT-02 Đối chiếu bảng thuộc tính vật phẩm theo lựa chọn. Đặt ca chạy tại `e2e/parity/OUTPUT-02.mjs` và kết quả tại `docs/qa/gis/OUTPUT-02.md`. | check: OUTPUT-02
- [ ] T059 [US7] FR-057 OUTPUT-03 Đối chiếu thước tỷ lệ, hướng Bắc, lưới, chú giải và nhãn động cập nhật đúng khung khi xoay hoặc đổi CRS. Đặt ca chạy tại `e2e/parity/OUTPUT-03.mjs` và kết quả tại `docs/qa/gis/OUTPUT-03.md`. | check: OUTPUT-03
- [ ] T060 [US7] FR-058 OUTPUT-04 Đối chiếu atlas theo từng đối tượng. Đặt ca chạy tại `e2e/parity/OUTPUT-04.mjs` và kết quả tại `docs/qa/gis/OUTPUT-04.md`. | check: OUTPUT-04
- [ ] T061 [US7] FR-059 OUTPUT-05 Đối chiếu xuất PDF, PNG và SVG cùng tỷ lệ. Đặt ca chạy tại `e2e/parity/OUTPUT-05.mjs` và kết quả tại `docs/qa/gis/OUTPUT-05.md`. | check: OUTPUT-05
- [ ] T062 [US7] FR-060 OUTPUT-06 Đối chiếu tách CRS lưu, dự án và hiển thị. Đặt ca chạy tại `e2e/parity/OUTPUT-06.mjs` và kết quả tại `docs/qa/gis/OUTPUT-06.md`. | check: OUTPUT-06
- [ ] T063 [US7] FR-061 OUTPUT-07 Đối chiếu đọc và ghi GeoJSON, GeoPackage, SHP ZIP, CSV, KML, GPX, DXF và GeoTIFF trên nguồn được phép. Đặt ca chạy tại `e2e/parity/OUTPUT-07.mjs` và kết quả tại `docs/qa/gis/OUTPUT-07.md`. | check: OUTPUT-07
- [ ] T064 [US7] FR-062 OUTPUT-08 Đối chiếu mở liên kết từ QGIS, trao đổi QGS/QGZ, QML và phản hồi xung đột hai chiều. Đặt ca chạy tại `e2e/parity/OUTPUT-08.mjs` và kết quả tại `docs/qa/gis/OUTPUT-08.md`. | check: OUTPUT-08

## US8 · Liên ứng dụng và làm việc nhóm

Hai tài khoản, hai tổ chức. Chuyển workspace khi đang soạn, ngắt kết nối rồi thu hồi quyền. Đếm sự kiện và kiểm tra không có dữ liệu chéo.

- [ ] T065 [US8] FR-063 COLLAB-01 Đối chiếu đồng bộ camera và lựa chọn 2D–3D bằng đúng CRS, thử địa hình, vật thể khuất và trả về góc cũ. Đặt ca chạy tại `e2e/parity/COLLAB-01.mjs` và kết quả tại `docs/qa/gis/COLLAB-01.md`. | check: COLLAB-01
- [ ] T066 [US8] FR-064 COLLAB-02 Đối chiếu mở tham chiếu CAD hai chiều, đổi bản vẽ, model/layout, kiểm đơn vị và phiên bản trước ghi. Đặt ca chạy tại `e2e/parity/COLLAB-02.mjs` và kết quả tại `docs/qa/gis/COLLAB-02.md`. | check: COLLAB-02
- [ ] T067 [US8] FR-065 COLLAB-03 Đối chiếu chuyển GIS, CAD, 3D trong một shell, giữ dự án, tab, nháp và đúng tổ chức. Đặt ca chạy tại `e2e/parity/COLLAB-03.mjs` và kết quả tại `docs/qa/gis/COLLAB-03.md`. | check: COLLAB-03
- [ ] T068 [US8] FR-066 COLLAB-04 Đối chiếu aI nêu lớp, phạm vi, phiên bản, xem trước và xin xác nhận ghi. Đặt ca chạy tại `e2e/parity/COLLAB-04.mjs` và kết quả tại `docs/qa/gis/COLLAB-04.md`. | check: COLLAB-04
- [ ] T069 [US8] FR-067 COLLAB-05 Đối chiếu gửi bình luận, giao và duyệt theo đối tượng. Đặt ca chạy tại `e2e/parity/COLLAB-05.mjs` và kết quả tại `docs/qa/gis/COLLAB-05.md`. | check: COLLAB-05
- [ ] T070 [US8] FR-068 COLLAB-06 Đối chiếu cài, cấp quyền, nâng cấp, tắt và gỡ plugin. Đặt ca chạy tại `e2e/parity/COLLAB-06.mjs` và kết quả tại `docs/qa/gis/COLLAB-06.md`. | check: COLLAB-06
- [ ] T071 [US8] FR-069 COLLAB-07 Đối chiếu kiểm tab, focus sau đóng, Esc, IME, thay kéo bằng phím và độ tương phản với giao diện sáng, tối, màu. Đặt ca chạy tại `e2e/parity/COLLAB-07.mjs` và kết quả tại `docs/qa/gis/COLLAB-07.md`. | check: COLLAB-07
- [ ] T072 [US8] FR-070 COLLAB-08 Đối chiếu đo thời gian đến ảnh đầu, p95 khi kéo và số ô tải ở 1280, 1440, 1920. Đặt ca chạy tại `e2e/parity/COLLAB-08.mjs` và kết quả tại `docs/qa/gis/COLLAB-08.md`. | check: COLLAB-08
- [ ] T073 [US8] FR-071 COLLAB-09 Đối chiếu ngắt mạng khi có nháp. Đặt ca chạy tại `e2e/parity/COLLAB-09.mjs` và kết quả tại `docs/qa/gis/COLLAB-09.md`. | check: COLLAB-09

## US9 · Phạm vi cũ ngoài 71 tiêu chí

Tệp, HTTP, hộp thư và thiết bị giả trong dev. Khóa duy nhất theo tác vụ. Nguồn có quyền, bị chặn, hết hạn và ngắt giữa chừng. Kiểm đầu ra bằng trình đọc độc lập.

- [ ] T074 [US9] FR-072 EXT-01 Đối chiếu sao lưu kèm phiên bản và quyền, phục hồi vào dự án khác, tệp hỏng phải rollback, không can thiệp dữ liệu thật. Đặt ca chạy tại `e2e/parity/EXT-01.mjs` và kết quả tại `docs/qa/gis/EXT-01.md`. | check: EXT-01
- [ ] T075 [US9] FR-073 EXT-02 Đối chiếu thu khảo sát và GPS, nối phiếu chi ERP bằng đúng tổ chức và dự án. Đặt ca chạy tại `e2e/parity/EXT-02.mjs` và kết quả tại `docs/qa/gis/EXT-02.md`. | check: EXT-02
- [ ] T076 [US9] FR-074 EXT-03 Đối chiếu flycam từ EXIF, GCP, ảnh trùng và thiếu tọa độ tới ảnh trực giao, DSM, mesh và báo cáo. Đặt ca chạy tại `e2e/parity/EXT-03.mjs` và kết quả tại `docs/qa/gis/EXT-03.md`. | check: EXT-03
- [ ] T077 [US9] FR-075 EXT-04 Đối chiếu kết nối WMS, WMTS, WFS, WCS, OGC API, XYZ, vector tile và xuất bản GIS Server. Đặt ca chạy tại `e2e/parity/EXT-04.mjs` và kết quả tại `docs/qa/gis/EXT-04.md`. | check: EXT-04
- [ ] T078 [US9] FR-076 EXT-05 Đối chiếu kiểm kiến trúc tài khoản, mở từ link cũ, lời mời, OAuth, hết hạn, MFA, đổi vai trò, phân vùng tổ chức và lỗi 401/403. Đặt ca chạy tại `e2e/parity/EXT-05.mjs` và kết quả tại `docs/qa/gis/EXT-05.md`. | check: EXT-05
- [ ] T079 [US9] FR-077 EXT-06 Đối chiếu mở Cloud, sao chép dự án, cấp chia sẻ và gỡ chia sẻ. Đặt ca chạy tại `e2e/parity/EXT-06.mjs` và kết quả tại `docs/qa/gis/EXT-06.md`. | check: EXT-06
- [ ] T080 [US9] FR-078 EXT-07 Đối chiếu tìm địa chỉ, dẫn đường, mạng lưới một chiều và dấu trang. Đặt ca chạy tại `e2e/parity/EXT-07.mjs` và kết quả tại `docs/qa/gis/EXT-07.md`. | check: EXT-07
- [ ] T081 [US9] FR-079 EXT-08 Đối chiếu nạp LAS, LAZ, COPC, EPT, mesh NetCDF và 3D Tiles. Đặt ca chạy tại `e2e/parity/EXT-08.mjs` và kết quả tại `docs/qa/gis/EXT-08.md`. | check: EXT-08
- [ ] T082 [US9] FR-080 EXT-09 Đối chiếu kết nối bộ cung cấp GRASS, GDAL và thuật toán tích hợp. Đặt ca chạy tại `e2e/parity/EXT-09.mjs` và kết quả tại `docs/qa/gis/EXT-09.md`. | check: EXT-09
- [ ] T083 [US9] FR-081 EXT-10 Đối chiếu kiểm tra manifest đối tác, module house_numbering, mã QR và kênh plugin QGIS. Đặt ca chạy tại `e2e/parity/EXT-10.mjs` và kết quả tại `docs/qa/gis/EXT-10.md`. | check: EXT-10
- [ ] T084 [US9] FR-082 EXT-11 Đối chiếu mở lại dự án lớn PostGIS, nạp theo vùng và mức zoom, hủy phản hồi cũ, giảm chi tiết nhưng giữ hình gốc khi biên tập. Đặt ca chạy tại `e2e/parity/EXT-11.mjs` và kết quả tại `docs/qa/gis/EXT-11.md`. | check: EXT-11
- [ ] T085 [US9] FR-083 EXT-12 Đối chiếu xem trang trợ giúp, giới thiệu, tải PWA, chẩn đoán đã lọc dữ liệu riêng tư và liên kết cũ từ desktop. Đặt ca chạy tại `e2e/parity/EXT-12.mjs` và kết quả tại `docs/qa/gis/EXT-12.md`. | check: EXT-12
## Sửa sai lệch đã tái hiện trên df6db6f

- [ ] T087 [US1] FR-001 FR-003 Chạy hai ca bằng Chromium cô lập trên bundle vừa dựng, dùng chung fixture tại `e2e/parity/session.mjs`, `scripts/verify-gis.mjs`, `docs/spec-gate.md`. | check: SHELL-01 SHELL-03
- [ ] T088 [US1] FR-003 Ngăn gửi tọa độ sang tìm chứng từ và thu hồi kết quả khi đóng workspace trong `packages/workbench/src/registries.ts`, `packages/workbench/src/components/CommandPalette.tsx`, `packages/workbench/tests/gis-commands.test.mjs`. | check: SHELL-03
- [ ] T089 [US1] FR-001 Gắn ID và dùng chung điều kiện khả dụng ở `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/desktopContext.ts`, `packages/workbench/src/gis/OnlineGis.tsx`, `packages/workbench/src/gis/MapControls.tsx`, `packages/workbench/src/gis/Navigation.tsx`, `packages/workbench/src/gis/commands.ts`. | check: SHELL-01
- [ ] T090 [US1] FR-003 Khôi phục truy vấn lớp, đối tượng đã nạp và tọa độ trong `packages/workbench/src/gis/locator.ts`, `packages/workbench/src/gis/projectModel.ts`. | check: SHELL-03

- [ ] T091 [US1] FR-001 FR-003 Nối nút lịch sử còn thiếu EDITHISTORY trong `packages/workbench/src/gis/EditHistory.tsx` và đối chiếu alias đã nối. | check: SHELL-03

- [ ] T092 [US1] FR-002 Giữ lịch sử khi chuyển thanh, tách/ghép cụm bằng tay và phím, xử lý phần tràn và bám theo khung bản đồ trong `packages/workbench/src/gis/ToolRows.tsx`, `packages/workbench/src/gis/ToolPalette.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/desktop.css`. | check: SHELL-02
- [ ] T093 [US1] FR-002 Kiểm tra trạng thái thanh nổi trong `packages/workbench/src/gis/layoutProfiles.ts`, `packages/workbench/tests/gis-layout-profiles.test.mjs`. | check: SHELL-02
- [ ] T094 [US1] FR-006 FR-002 Khóa focus khung bị che, giữ nháp, bật toàn màn hình GIS và khôi phục cấu hình thanh ở `packages/workbench/src/gis/useGisLayout.ts`, `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/commands.ts`. | check: SHELL-06

- [ ] T095 [US1] FR-004 Đưa tỷ lệ danh nghĩa, khóa tỷ lệ và phóng đại ký hiệu, nhãn, con trỏ vào `packages/workbench/src/gis/displayScale.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/Navigation.tsx`, `packages/workbench/tests/gis-display-scale.test.mjs`. | check: SHELL-04
- [ ] T096 [US1] FR-004 Ngừng cập nhật khung hình, giữ khung cuối, báo tiến độ và lỗi theo lớp, nguồn ảnh trong `packages/workbench/src/gis/useMapSurface.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/cartography.tsx`, `apps/web/src/gis/ProjectBackground.tsx`, `apps/web/src/gis/GoogleTiles.tsx`. | check: SHELL-04
- [ ] T097 [US1] FR-004 Thêm nút Render, tỷ lệ, phóng đại và thu gọn thanh khi mở AI cùng dock phải trong `packages/workbench/src/gis/MapReadout.tsx`, `packages/workbench/src/gis/gisMap.css`, `packages/workbench/src/gis/desktop.css`. | check: SHELL-04
- [ ] T098 [US2] FR-009 FR-010 Điều chỉnh bộ chia bằng phím, kéo đường chỉ và hủy không đổi camera trong `packages/workbench/src/gis/useDockEdges.ts`, `packages/workbench/src/gis/useGisLayout.ts`, `packages/workbench/src/gis/desktop.css`. | check: DOCK-01
- [ ] T099 [US2] FR-010 Giữ khung nổi bên trong Dockview khi ghép tách, khôi phục và đổi cỡ tại `packages/workbench/src/gis/DockTool.tsx`, `packages/workbench/src/gis/useGisLayout.ts`, `packages/workbench/src/gis/desktop.css`. | check: DOCK-02
- [ ] T100 [US2] FR-009 FR-010 Giữ kích thước cột trái khi thu cửa sổ từ bố cục có khung phải rộng tối đa tại `packages/workbench/src/WorkspaceDock.tsx`. | check: DOCK-01
- [ ] T101 [US2] FR-010 Phục hồi ba mẫu QGIS, Bản đồ và Phân tích từ chrome-preferences.ts, thử đổi qua lại, bố cục cá nhân và F5 tại `packages/workbench/src/gis/LayoutLibrary.tsx`, `packages/workbench/src/gis/layoutProfiles.ts`, `packages/workbench/src/gis/desktop.css`, `packages/workbench/tests/gis-layout-profiles.test.mjs`. | check: DOCK-02

- [ ] T102 [US2] FR-014 Khôi phục thao tác trực tiếp trên dòng lớp, lớp rỗng, chọn, nhãn, bút, khóa, tên riêng, menu và bàn phím tại `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/LayerRowTools.tsx`, `packages/workbench/src/gis/LayerActions.tsx`, `packages/workbench/src/gis/desktop.css`. | check: DOCK-06
- [ ] T103 [US2] FR-014 FR-015 Tách quyền chọn bản đồ khỏi hiển thị, khóa cá nhân theo dự án và chỉ báo chú giải tại `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/layerPreferences.ts`, `packages/workbench/tests/gis-layer-preferences.test.mjs`. | check: DOCK-07
- [ ] T104 [US1] FR-007 Khôi phục camera và công cụ xem sau F5 theo dự án tại `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/cameraResume.ts`, `packages/workbench/tests/gis-camera-resume.test.mjs`. | check: SHELL-07
- [ ] T105 [US1] FR-008 Kiểm tra quyền phiên và tách trạng thái khi đổi tài khoản, tổ chức tại `packages/workbench/src/gis/OnlineGis.tsx`, `packages/workbench/src/gis/frameworkGis.ts`, `packages/workbench/src/gis/useProject.ts`. | check: SHELL-08

- [ ] T106 [US1] FR-007 Kiểm tra góc xoay và nghiêng giữ sau F5, chủ động đặt lại góc trước ca đồng bộ bản đồ tại `e2e/spatial-tools.local.mjs`. | check: SHELL-07

- [ ] T107 [US2] FR-011 Kiểm tra trang nguồn, lọc lớp, lấy quyền mới khi thả vào bản đồ, hủy khi nguồn hoặc dự án thay đổi tại `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/useProject.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/sourceCatalog.ts`, `packages/workbench/src/gis/desktop.css`, `packages/workbench/tests/gis-source-catalog.test.mjs`. | check: DOCK-03
- [ ] T108 [US2] FR-012 Trình quản lý kết nối dự án, chọn lớp PostGIS và xem mẫu tọa độ theo CRS, nạp có hủy, truy vấn kết nối đã duyệt tại `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/commands.ts`, `packages/workbench/src/gis/SourceManager.tsx`, `packages/workbench/src/gis/sourceManager.css`, `packages/workbench/src/gis/sourcePreview.ts`, `packages/workbench/src/gis/api.ts`, `packages/workbench/tests/gis-source-preview.test.mjs`. | check: DOCK-04
- [ ] T109 [US2] FR-013 Kiểm tra tập chọn nhóm nhiều cấp và thứ tự khi kéo thả, đổi tên và mở lại tại `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/LayerActions.tsx`, `packages/workbench/src/gis/layerTree.ts`. | check: DOCK-05

- [ ] T110 [US2] FR-012 Áp dụng CRS hiển thị vừa chọn sau khi nạp thành công, giữ hệ gốc của lớp tại `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/MapReadout.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/projectModel.ts`. | check: DOCK-04

- [ ] T111 [US3] FR-020 Bổ sung phân loại theo trường, khoảng, màu riêng từng nhóm và chú giải trên cây, bản đồ, địa cầu sau khi tái hiện thiếu bộ chọn trong 3f8a02e tại `packages/workbench/src/gis/classification.ts`, `packages/workbench/src/gis/ClassificationEditor.tsx`, `packages/workbench/src/gis/classification.css`, `packages/workbench/src/gis/mapLabels.ts`, `packages/workbench/src/gis/LayerProperties.tsx`, `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/MapLibreSurface.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/tests/gis-classification.test.mjs`, `apps/web/src/gis/GlobeView.tsx`. | check: STYLE-02

- [ ] T112 [US2] FR-016 FR-017 Tách chủ đề lớp, nhóm độc quyền, thứ tự vẽ và từng trục camera. Tái hiện tại ccefede, ẩn Ranh giới làm mất lớp phụ, chưa có chọn chủ đề hoặc theo từng trục. Sửa `packages/workbench/src/gis/mapThemes.ts`, `packages/workbench/src/gis/useMapThemes.ts`, `packages/workbench/src/gis/ThemeControls.tsx`, `packages/workbench/src/gis/themes.css`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/useProject.ts`, `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/LayerActions.tsx`, `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/ReviewPanels.tsx`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/tests/gis-themes.test.mjs`. | check: DOCK-08 DOCK-09

- [ ] T113 [US2] FR-018 Trên df4b04f menu lớp thiếu gỡ tham chiếu khỏi bản đồ. Tách cây khỏi danh mục, xác nhận trước khi sửa bản nháp, lưu phiên bản và mở lại qua PostGIS trong `packages/workbench/src/gis/useProject.ts`, `packages/workbench/src/gis/useMapDocument.ts`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/LayerActions.tsx`, `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/SourceManager.tsx`. | check: DOCK-10

- [ ] T114 [US1] FR-005 Trên 526f07e chỉ có bốn lệnh Thiết lập, chưa đổi phím, F7 trùng ở cây và khung, màu chọn cố định. Cho từng tài khoản đặt lại phím và màu chọn, giữ ưu tiên phím theo ngữ cảnh, dùng lại màu Framework và tùy chọn thanh công cụ tại `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/desktopContext.ts`, `packages/workbench/src/gis/commands.ts`, `packages/workbench/src/gis/MapControls.tsx`, `packages/workbench/src/gis/Navigation.tsx`, `packages/workbench/src/gis/EditHistory.tsx`, `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/OnlineGis.tsx`, `packages/workbench/src/gis/shortcuts.ts`, `packages/workbench/src/gis/GisPreferences.tsx`, `packages/workbench/src/gis/gisPreferences.css`, `packages/workbench/tests/gis-shortcuts.test.mjs`. | check: SHELL-05

- [ ] T115 [US5] FR-036 FR-037 FR-038 FR-044 Ảnh e0da17d còn form thêm đối tượng trong dock, không đo trên nét. Sửa trọn luồng vẽ, Space, chốt chuột phải, thông tin và nhập thuộc tính. `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/LiveMeasurements.tsx`, `packages/workbench/src/gis/drawing.css`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/OnlineGis.tsx`, `packages/workbench/src/gis/GisWorkbench.tsx`, `packages/workbench/src/gis/mapSelection.ts`. | check: EDIT-02

- [ ] T116 [US7] FR-014 FR-061 Menu e0da17d thiếu xuất lớp. Cho chọn phạm vi, cột và tải bản sao theo quyền. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/LayerExport.tsx`, `packages/workbench/src/gis/layerExport.ts`, `packages/workbench/src/gis/LayerActions.tsx`, `e2e/gis-fixtures.mjs`, `scripts/gis-session-export.patch`. Kiểm gateway riêng từ gói nguồn 9c636208, chặn sai dự án và xác minh SHA-256 trước tải. | check: OUTPUT-07

- [ ] T117 [US1] FR-001 Hook chưa gom đợt, chưa rà thiếu trước báo cáo. Cập nhật quy trình cho phiên và agent theo yêu cầu chủ dự án. `.codex/hooks.json`, `AGENTS.md`, `docs/spec-gate.md`, `scripts/spec-gate.mjs`, `scripts/spec-gate.test.mjs`, `scripts/verify-gis.mjs`. | check: spec-gate

- [ ] T118 [US5] FR-039 FR-042 Tại 1f69138 chỉ có đỉnh và cạnh, thiếu ΔX/ΔY. Bổ sung bắt dính, nhập tương đối và đường dựng. `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/mapSnap.ts`, `packages/workbench/src/gis/snapOptions.ts`, `packages/workbench/src/gis/SnapPanel.tsx`, `packages/workbench/src/gis/DigitizingPanel.tsx`, `packages/workbench/src/gis/sketchConstraints.ts`, `packages/workbench/src/gis/drawing.css`, `packages/workbench/src/gis/LiveMeasurements.tsx`. | check: EDIT-04 EDIT-07

- [ ] T119 [US8] FR-070 Chạy phép đo tách khỏi các trình duyệt đồng thời để tránh sai số tại `scripts/verify-gis-parity.mjs`. | check: COLLAB-08

## Nghiệm thu
- [ ] T086 FR-001 Tổng hợp `docs/qa/gis/acceptance.md`, chặn công bố tương đương khi thiếu ca, có kết quả chặn hoặc chưa so dữ liệu. | check: all cases

T001 → T002 → US1 và US2 là lát cắt đầu. Sau đó tuân theo các phụ thuộc trong plan.md. Ví dụ US3 và US4 có thể đo riêng sau khi khóa fixture. Mỗi task T003–T085 chạy độc lập theo mã dòng. Các task này kiểm tra trước, chưa cấp quyền viết lại module. Khi lệch phải thêm task sửa có đường dẫn đích và chạy lại chính ca đó. T086 sau toàn bộ ca.

- [ ] T120 [US1] FR-001 Cổng kết thúc cho phép xóa trạng thái dù đã chọn đợt kế tiếp. Giữ ghi chú qua phiên, ngăn kết thúc nhầm. `scripts/spec-gate.mjs`, `scripts/spec-gate.test.mjs`, `docs/spec-gate.md`. | check: spec-gate
- [ ] T121 [US8] FR-070 Giới hạn số trình duyệt đồng thời lúc đo ở máy chủ dùng chung. `scripts/verify-gis-parity.mjs`. | check: COLLAB-08
- [ ] T122 [US9] FR-082 FR-070 Sau e78e071 vẫn tải theo trang 500 dòng, chưa đọc vùng và p95 khi kéo 1920 đạt 60,1 ms. Nối các đường đọc có kiểm tra phiên bản và tối ưu vẽ. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/mapWindow.ts`, `packages/workbench/src/gis/useWindowLayers.ts`, `packages/workbench/src/gis/useProject.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/useMapSurface.ts`, `packages/workbench/src/gis/MapLibreSurface.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/gisMap.css`. Adapter tách riêng ở vùng dev gateway49 từ nguồn 47, kiểm quyền trước khi phát hành. | check: EXT-11 COLLAB-08
- [ ] T123 [US8] FR-069 Enter ngay sau lọc EDITHISTORY có thể nhận chỉ số chọn cũ. Đồng bộ bàn phím `packages/workbench/src/components/CommandPalette.tsx`. | check: COLLAB-07
- [ ] T124 [US4] FR-028 FR-029 FR-030 FR-031 Bảng sau 526be8e mới sắp xếp và tìm trong các hàng đã nạp. Tách dữ liệu truy vấn khỏi hình dùng sửa. Nối truy vấn PostGIS và chọn theo lớp từ bảng, `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/attributeQuery.ts`, `packages/workbench/src/gis/AttributeTable.tsx`, `packages/workbench/src/gis/attributeTable.css`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/mapSelection.ts`, `packages/workbench/src/gis/useProject.ts`. Adapter gateway50 thêm POST truy vấn đọc theo lớp và kiểm CSRF. | check: TABLE-01 TABLE-02 TABLE-03 TABLE-04
- [ ] T125 [US4] FR-032 FR-033 FR-034 FR-035 Sau 2c3f9b9, commit một dòng, thiếu kế hoạch sửa nhiều hàng, cột và thống kê phạm vi. Đối chiếu table-columns.ts và Rust editing/mod.rs. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/AttributeTable.tsx`, `packages/workbench/src/gis/attributeQuery.ts`, `packages/workbench/src/gis/attributeTable.css`, `packages/workbench/src/gis/TableTools.tsx`, `packages/workbench/src/gis/tablePlan.ts`, `packages/workbench/src/gis/FieldCalculator.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/projectModel.ts`. Dùng chung bộ tính số thập phân với GIS tệp tại `packages/workbench/src/gis/fieldMath.ts`, `packages/workbench/package.json`, `apps/web/src/gis/fieldMath.ts`. | check: TABLE-05 TABLE-06 TABLE-07 TABLE-08
- [ ] T126 [US4] FR-032 Khi đảo giao dịch bảng, API 277af6fb làm tròn tọa độ 106.01100000000001. Tách khôi phục thuộc tính khỏi đảo hình, kiểm cả hướng làm lại và biên nhận. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/EditHistory.tsx`, `e2e/parity/TABLE-05.mjs`, `docs/qa/gis/TABLE-05.md`. | check: TABLE-05
- [ ] T127 [US5] FR-038 FR-043 Đối chiếu pendingEdit và commitVerifiedEdit tại 0c49d376, phục hồi biên nhận nháp và giữ hình khi đảo thuộc tính tính từ biểu thức. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/EditHistory.tsx`, `packages/workbench/tests/gis-edit-history.test.mjs`. | check: EDIT-03 EDIT-08
- [ ] T128 [US5] FR-040 FR-041 Ở dfc5d61 Biên tập còn thiếu cắt, ghép, vòng trong, xóa tập chọn, kiểm tra theo quy tắc PostGIS. Bổ sung theo AdvancedEditor.tsx và geometry-preview, topology-errors. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/geometryPlan.ts`, `packages/workbench/src/gis/mapSelection.ts`, `packages/workbench/src/gis/GeometryReview.tsx`, `packages/workbench/src/gis/geometryReview.css`, `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/ToolIcon.tsx`, `packages/workbench/src/gis/commands.ts`, `packages/workbench/src/gis/projectModel.ts`. Gateway52 riêng chỉ bổ sung đúng GET topology-errors và POST geometry-preview với kiểm tra theo tổ chức. | check: EDIT-05 EDIT-06
- [ ] T129 [US6] FR-045 FR-046 FR-047 FR-048 FR-049 Sau 2d21581 chỉ có chạy từng nguồn và mã cuối trong useRef. Bổ sung tìm theo nhà cung cấp và bí danh, đánh dấu, kiểm kế hoạch, hàng đợi nhiều nguồn và đối soát biên nhận theo quyền. `packages/workbench/src/gis/ProjectProcessing.tsx`, `packages/workbench/src/gis/processing.ts`, `packages/workbench/src/gis/processingQueue.ts`, `packages/workbench/src/gis/processing.css`, `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/Desktop.tsx`. | check: PROC-01 PROC-02 PROC-03 PROC-04 PROC-05
- [ ] T130 [US6] FR-050 Sau 2f9f896 lô chạy độc lập chưa nối đầu ra với đầu vào. Nối mô hình PostGIS theo 0c49d376 ProcessingModeler và model-run-journal, đồ thị 12 bước, lưu bản sao, xung đột phiên bản, khôi phục sau F5. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/processingModel.ts`, `packages/workbench/src/gis/ProcessingModeler.tsx`, `packages/workbench/src/gis/ProjectProcessing.tsx`, `packages/workbench/src/gis/processing.css`. | check: PROC-06
- [ ] T131 [US6] FR-051 FR-052 FR-053 Ở d79edd8 nền chỉ có Google và Natural Earth. Nối danh mục, tính raster, xem ô ảnh xác thực, điểm khống chế ảnh và tập chọn vector. `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/GeometryReview.tsx`, `packages/workbench/src/gis/raster.ts`, `packages/workbench/src/gis/RasterSurface.tsx`, `packages/workbench/src/gis/RasterStudio.tsx`, `packages/workbench/src/gis/raster.css`, `packages/workbench/src/gis/controlPoints.ts`, `packages/workbench/src/gis/ControlPoints.tsx`. | check: PROC-07 PROC-08 PROC-09
- [ ] T132 [US7] FR-054 FR-055 FR-056 FR-057 FR-058 FR-059 Ở e88fccd chuỗi thời gian cố định 800 ms và thiếu trình in. Nối bản mẫu độc lập, atlas, biên nhận máy chủ và xuất khung. `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/ReviewPanels.tsx`, `packages/workbench/src/gis/PrintStudio.tsx`, `packages/workbench/src/gis/print.css`, `packages/workbench/src/gis/printPlan.ts`, `packages/workbench/src/gis/printRender.ts`, `packages/workbench/src/gis/printDownload.ts`, `packages/workbench/src/gis/FrameControls.tsx`. | check: PROC-10 OUTPUT-01 OUTPUT-02 OUTPUT-03 OUTPUT-04 OUTPUT-05
- [ ] T133 [US3] FR-021 FR-022 FR-023 FR-027 Sau 9a6795d còn thiếu ký hiệu theo quy tắc, biểu thức có kiểu, nhãn động và lọc ngay trong dock Kiểu lớp. `packages/workbench/src/gis/classification.ts`, `packages/workbench/src/gis/ClassificationEditor.tsx`, `packages/workbench/src/gis/LabelEditor.tsx`, `packages/workbench/src/gis/layerProperties.css`, `packages/workbench/src/gis/LayerProperties.tsx`, `packages/workbench/src/gis/LayerDock.tsx`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/mapLabels.ts`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/MapLibreSurface.ts`, `packages/workbench/src/gis/FieldCalculator.tsx`, `packages/workbench/src/gis/ExpressionInput.tsx`, `packages/workbench/src/gis/expressions.ts`, `packages/workbench/src/gis/styleRules.ts`, `packages/workbench/src/gis/LayerRowTools.tsx`, `packages/workbench/src/gis/RuleEditor.tsx`, `packages/workbench/src/gis/expressions.css`, `packages/workbench/src/gis/ProjectLayers.tsx`, `packages/workbench/src/gis/printRender.ts`, `packages/workbench/src/gis/printPlan.ts`, `packages/workbench/src/gis/PrintStudio.tsx`, `packages/workbench/src/gis/classification.css`, `packages/workbench/src/gis/useMapSurface.ts`, `apps/web/src/gis/GlobeView.tsx`. | check: STYLE-03 STYLE-04 STYLE-05 STYLE-09
- [ ] T134 [US3] FR-024 FR-025 FR-026 Sau 94d9758 thiếu trao đổi kiểu, biểu mẫu quan hệ và thông tin tương tác. `packages/workbench/src/gis/styleExchange.ts`, `packages/workbench/src/gis/StyleExchange.tsx`, `packages/workbench/src/gis/layerProfiles.ts`, `packages/workbench/src/gis/TableTools.tsx`, `packages/workbench/src/gis/LayerProfiles.tsx`, `packages/workbench/src/gis/layerProperties.css`, `packages/workbench/src/gis/LayerProperties.tsx`, `packages/workbench/src/gis/mapLabels.ts`, `packages/workbench/src/gis/classification.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/AttributeTable.tsx`, `packages/workbench/src/gis/LayerRowTools.tsx`, `packages/workbench/src/gis/LayerActions.tsx`, `packages/workbench/src/gis/styleRules.ts`, `packages/workbench/src/gis/ExpressionInput.tsx`. | check: STYLE-06 STYLE-07 STYLE-08
- [ ] T135 [US7] FR-060 FR-062 Sau 18e06c1 còn thiếu thiết lập hệ dự án, lựa chọn hệ đầu ra, so với PROJ và trao đổi tệp cấu hình dự án QGIS. `packages/workbench/src/gis/displayCrs.ts`, `packages/workbench/src/gis/CrsPicker.tsx`, `packages/workbench/src/gis/MapReadout.tsx`, `packages/workbench/src/gis/MapDocumentPanel.tsx`, `packages/workbench/src/gis/mapDocument.css`, `packages/workbench/src/gis/projectModel.ts`, `packages/workbench/src/gis/useMapDocument.ts`, `packages/workbench/src/gis/mapLabels.ts`, `packages/workbench/src/gis/Panels.tsx`, `packages/workbench/src/gis/LayerExport.tsx`, `packages/workbench/src/gis/layerExport.ts`, `packages/workbench/src/gis/api.ts`, `packages/workbench/src/gis/qgisProject.ts`, `packages/workbench/src/gis/GisMap.tsx`, `packages/workbench/src/gis/styleExchange.ts`, `packages/workbench/src/gis/QgisExchange.tsx`, `packages/workbench/src/gis/ProjectTools.tsx`, `packages/workbench/src/gis/OnlineGis.tsx`, `packages/workbench/src/gis/Desktop.tsx`, `packages/workbench/src/gis/useProject.ts`, `packages/workbench/src/gis/SourceManager.tsx`. | check: OUTPUT-06 OUTPUT-08
