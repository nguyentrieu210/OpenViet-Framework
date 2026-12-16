# SPEC 029 — Đối chiếu và phục hồi GIS desktop

## Đích nghiệm thu

Người dùng mở GIS từ Framework, làm việc trực tuyến trên dự án PostgreSQL/PostGIS tại cùng tên miền, thao tác được bằng chuột và bàn phím như các luồng desktop tham chiếu. Giữ lựa chọn của người dùng về Google Satellite mặc định, chuyển 2D/Địa cầu ở góc dưới phải, modal thuộc tính lớp và một Workbench. Di động thuộc phần mở rộng riêng.

## Nguồn và cách giải quyết khác biệt

- [Mã OpenVietGis ngay trước khi gỡ](https://github.com/nguyentrieu210/OpenVietGis/tree/0c49d37605ae85cf94e8fbc891e78a1c77313043/apps/frontend/src), cây a8ab79edb3a27e5d6c5854e18a8deb1b111409da. LiveApp là điểm vào. ProjectDesk đã nghỉ chỉ là tài liệu lịch sử.
- [Ma trận 71 tiêu chí](https://github.com/nguyentrieu210/OpenVietGis/blob/0c49d37605ae85cf94e8fbc891e78a1c77313043/tests/fixtures/legacy-qgis/feature-matrix.md) và [QGIS Desktop 3.44](https://docs.qgis.org/3.44/en/docs/user_manual/index.html). Giữ mã cũ, đánh giá lại từ đầu. Chương 27 là tài liệu tham khảo. Các chương 1–26 được phân công bên dưới.
- [SPEC 084–103 cũ](https://github.com/nguyentrieu210/OpenVietGis/tree/0c49d37605ae85cf94e8fbc891e78a1c77313043/specs) dùng để rà hành vi. Ưu tiên yêu cầu chủ sản phẩm và SPEC 005, 006, 019, 022, 027 của Framework khi khác nền tảng. Giữ OpenViệt ID, OIDC, PKCE, MFA và phân quyền bên máy chủ. Không dựng hệ danh tính thứ hai.
- Hành vi QGIS cần host native, Python, thiết bị hoặc nhà cung cấp ngoài được ghi riêng là thiếu, có chặn hoặc có phương án tương đương đã kiểm chứng. Không xóa khỏi danh sách chỉ vì trình duyệt thiếu API. Cấm biến gói plugin thành mã tùy ý trong phiên người dùng.
- Mỗi lệnh, bí danh và biến thể quyền là một ca chạy riêng. Những cụm có nhiều thuật toán, định dạng, kiểu hình hoặc nhà cung cấp phải tách kết quả từng mục. Bổ sung cả chức năng phát hiện khi chạy với vai trò và plugin khác. Ma trận lịch sử không phải danh mục đầy đủ mọi phiên bản QGIS.

## Bổ sung từ thao tác desktop và ảnh e0da17d

Đối chiếu LiveApp.tsx, CoreMapTools.tsx, hotkeys.ts và packages/spatial-workspace/src/space-pan.ts tại 0c49d376. Giữ cách rê khi giữ Space, công cụ tạm thời và phép đo cầu của frontend cũ. Yêu cầu sản phẩm bổ sung vị trí hiển thị và cách chốt nét dưới đây.

- EDIT-01.a Giữ Space khi trỏ bản đồ để rê hoặc kéo tạm, thả để tiếp tục vẽ đúng công cụ, không thêm đỉnh, không mất nháp hoặc lịch sử. Đổi tab, mất focus, hủy con trỏ phải nhả tạm. Bỏ qua ô nhập, nút đang có focus, IME và hộp thoại.
- EDIT-02.a Trên bản đồ hiện tọa độ điểm, chiều dài đường, diện tích và chu vi vùng, chiều dài cạnh và hướng cạnh đang vẽ. Phân biệt xem trước theo con trỏ với đỉnh đã đặt. Cập nhật khi bắt dính, dùng khóa, kéo, chèn, xóa, hoàn tác, làm lại. Không công bố diện tích của hình chưa đủ đỉnh hoặc không hợp lệ.
- EDIT-02.b Bấm phải đứng yên hoặc Áp dụng chốt các đỉnh đã đặt, không lấy điểm con trỏ, không tự ghi. Thiếu đỉnh thì giữ nháp và hướng dẫn. Kéo phải vẫn xoay nghiêng. Đo có thể dừng xem kết quả, đo lại hoặc thoát.
- EDIT-03.a Đối tượng mới mở hộp thoại nhập theo schema, có tên lớp, kiểu hình, số đo và mã kỹ thuật thu gọn. Hủy hoặc Esc không ghi. Giữ dữ liệu khi sai trường, xử lý xung đột và chặn ghi kép. Khi chọn hình đã lưu, xem tên, số đo, thuộc tính và tọa độ trong bảng thông tin. Thử thêm, di chuyển, sửa thuộc tính, xóa và tải lại trên PostGIS riêng.
- EDIT-09.a Ghi rõ số đo xấp xỉ trên cầu bán kính 6 371 008,8 m, XY WGS 84 và đơn vị tự đổi. So riêng với chuẩn cùng mô hình. Phép đo ellipsoid, CRS phẳng và các hình phức tạp phải có bằng chứng riêng.
- OUTPUT-07.a Chuột phải trên lớp hoặc mở bằng bàn phím cho xuất toàn lớp, kể cả lớp trống, hoặc chỉ đối tượng đã chọn trong lớp, chọn trường, tên và định dạng. Kiểm quyền xuất trước và sau đọc đủ trang, cô lập dự án, từ chối dữ liệu đổi phiên bản, thiếu, trùng hoặc bị thu hồi. Hủy không tải tệp. Kiểm từng định dạng, Unicode, dữ liệu nguy hiểm cho bảng tính và khả năng mở lại.
- OUTPUT-07.b GeoPackage và Shapefile ZIP đi qua gateway cùng miền, chỉ GET biên nhận và tệp, POST xem trước và xác nhận. So tổ chức, dự án, nguồn, lớp, phiên bản, số đối tượng, loại nội dung, số byte và SHA-256. Người dùng duyệt các cảnh báo chuyển đổi bắt buộc trước khi tạo.
- FR-001.a Mỗi phiên thực hiện cả đợt công việc có liên quan đã giao. Trước khi kết luận, đối chiếu nguồn, cập nhật yêu cầu còn thiếu, tiếp tục các việc được phép, ghi phần chưa thể làm và nguyên nhân cụ thể. Kiểm chung sau khi hoàn tất mã và ca thử của đợt. Mọi sửa sau đó làm mất hiệu lực kết quả cũ.

- FR-001.b Khi ghi cụm tiếp theo, nhắc đúng nội dung cụm ở lần chuyển phiên và khi yêu cầu dừng báo cáo. Không xóa trạng thái bằng finish khi còn việc. Chỉ kết thúc bình thường sau khi rà xong và ghi đúng cây đã kiểm, hoặc khi bị chặn có lý do. Người dùng vẫn có thể dừng bất kỳ lúc nào. Nếu thay đổi tệp sau khi ghi commit, bằng chứng cũ không được dùng để kết luận.

- EDIT-04.a Theo canonicalSnap và snap-math của OpenVietGis 0c49d376, hỗ trợ chế độ thông minh, trung điểm, giao điểm và chân vuông góc. Ưu tiên điểm đặc biệt gần nhất trước cạnh, ưu tiên đỉnh khi hòa. Chỉ xét 128 đoạn gần nhất khi tìm cặp cắt. Không coi hai đầu mút chung là giao điểm. Lấy trung điểm và giao điểm theo XY gốc, lọc khoảng cách trong đơn vị đang chọn, tôn trọng ngưỡng nhỏ hơn của hai lớp.
- EDIT-04.b Cho bắt vào các đỉnh và đoạn của nét dở theo lựa chọn, bỏ đỉnh đang kéo và cạnh kề, không bắt lại đỉnh cuối khi nối tiếp. Ký hiệu riêng cho từng loại, không tự áp dụng thay đổi dữ liệu. Lưu tùy chọn theo tài khoản và dự án.
- EDIT-07.a Nhập độ lệch ΔX, ΔY theo mét chiếu từ đỉnh trước, hỗ trợ số âm và dấu phẩy. Giữ riêng chế độ kinh vĩ độ và khoảng cách trắc địa. Đường dựng là hướng tạm để đặt đỉnh chính xác, không tự ghi vào lớp.
- COLLAB-08.a Đo khung thực tế bằng requestAnimationFrame trên Chromium cô lập, ghi kích thước canvas, máy, bộ kết xuất, tách thời gian tải với p95 của từng lượt. Ảnh tổng hợp không chứng minh hiệu năng mạng Google. Không đánh dấu đạt nếu phần cứng thử không đại diện.

- EXT-11.a Mốc 0c49d376, viewport-preview.ts và map_render.rs. Lớp đọc được có 1.001 đến 50.000 đối tượng dùng phạm vi toàn lớp và cửa sổ EPSG:4326 theo bốn góc sau xoay, nghiêng và zoom. Thiếu phạm vi hoặc dịch vụ phải còn trang gốc và thông báo phần chưa tải. Không hiển thị dữ liệu bị lọc khi chỉ có hình.
- EXT-11.b Không biến hình hiển thị thành hàng thuộc tính. Đọc đối tượng gốc theo ID và phiên bản trước khi đưa vào bảng, chọn hoặc sửa. Loại bản trùng với trang gốc. Hủy phản hồi cũ, từ chối sai tổ chức, dự án, lớp, nguồn, CRS, phiên bản. Dùng đường đọc GET riêng có kiểm tra quyền. Đơn giản hóa nét hiển thị theo tỷ lệ, giữ nguyên tọa độ dùng cho sửa, phép đo và xuất. Hạn chế song song và báo khi vượt giới hạn dữ liệu.
- COLLAB-07.a Enter mở đúng lệnh đầu tiên sau khi thu hẹp kết quả. Bỏ qua phím khi bộ gõ IME đang ghép chữ. Kiểm EDITHISTORY và thoát bằng Esc.
- COLLAB-08.b Kiểm riêng thời gian khung khi kéo màn hình lớn với ảnh giả lập và dự phòng SVG. Khi nghỉ phải trả lại độ phân giải gốc, không làm thay đổi tọa độ.

- TABLE-01.a Ghim tổ chức, dự án, lớp, nguồn và hai phiên bản khi đổi trang. Đổi lớp hoặc thu hồi quyền hủy đọc dở. Bỏ chọn lớp hiện tại phải giữ tập chọn của lớp khác.
- TABLE-02.a Đối chiếu AttributeServerQuery, table-query và query-filters của 0c49d376 với queries/mod.rs. Truy vấn thuộc tính không tải hình, phân trang 100 hàng, yêu cầu dấu nhận diện truy vấn từ trang thứ hai, đối chiếu tổng số, ID, schema, hướng sắp xếp và null. Phân biệt rõ tìm nhanh trong phần đã tải và truy vấn toàn lớp.
- TABLE-03.a Theo query-selection.ts, thay, thêm, trừ, giao và đảo trong phạm vi lớp. Giới hạn 5.000 ID, không ghi nhận tập chọn dở. Kiểm thử mẫu rỗng, thay đổi phạm vi giữa hai trang, lỗi quyền. Truy vấn vị trí phải ghim phiên bản lớp tham chiếu. Không dùng hình của truy vấn làm bản gốc để biên tập.
- TABLE-04.a Dùng cùng kết quả ở dạng hàng và dạng phiếu, hiển thị đủ nhãn trường theo schema, tách biệt chuỗi rỗng, số 0, false và NULL. Không đoán liên kết hay mở URL từ dữ liệu tự do.

- TABLE-05.a Theo ovg-storage editing/mod.rs, không chia giao dịch thường khi vượt 2.000 thao tác. Mỗi dòng có FID duy nhất và bộ thuộc tính đủ trường, không gửi hình khi chỉ sửa thuộc tính. Đối chiếu quyền lớp, khóa cá nhân và hai phiên bản. Trước khi ghi phải có xem trước, thông báo lỗi theo mã dòng. Nếu mất biên nhận, giữ nguyên mã và nội dung, cấm tự gửi lượt mới.
- TABLE-06.a Phân biệt thay đổi lưu trên nguồn, cột ảo và giá trị tính thử. Khi đổi tập chọn hoặc phiên bản thì bỏ xem trước cũ. Không tạo cột vật lý nếu máy chủ chưa hỗ trợ đổi schema.
- TABLE-07.a Theo table-columns.ts mốc 0c49d376, ràng buộc cột theo schema, không trùng, rộng 70–600 px. Chỉ dùng trường được phép, tránh công thức từ văn bản khi chép sang bảng tính, giữ số âm dạng số. Nhớ cấu hình tách theo tài khoản, dự án và lớp.
- TABLE-08.a Phân biệt trang, tập chọn và toàn lớp. Không gọi thống kê trang là toàn nguồn. Thử đối tượng chồng ở ba lớp, giá trị NULL, tập rỗng, thu hồi quyền và đổi phiên bản giữa các trang.

## Quy tắc chấp nhận chung

1. Mỗi ca có fixture tổng hợp, vai trò, thao tác mở, kết quả, điều kiện thất bại, số phiên bản, mã kiểm thử, ảnh trước và sau hoặc số đo, SHA đã chạy. So với bản cũ hoặc bản ghi tham chiếu và kết quả QGIS cùng đầu vào. Khi chưa có chuẩn, ghi thiếu bằng chứng. Tuyệt đối không đánh dấu đạt chỉ vì có một nút, endpoint, tài liệu hay test giả.
2. Từng thao tác ghi thử quyền đọc, quyền ghi, bị thu hồi, xung đột, ngắt mạng và tải lại. Hủy phải giữ dữ liệu gốc. Hai tab không nhân đôi giao dịch. Đóng hoặc đổi tổ chức xóa dữ liệu cũ khỏi giao diện. Lỗi dịch vụ không tự mở bản tệp.
3. Cấu hình cá nhân tách khỏi dữ liệu dự án. Khi bỏ một công cụ, trả focus và giữ camera, vùng chọn và bản nháp. Hai theme chính cùng một theme màu phải đọc được trên desktop.
4. Mục tiêu kỹ thuật đề xuất cho fixture nội bộ là p95 thời gian khung hình tối đa 33 ms khi kéo sau làm nóng trên máy tham chiếu, 0 khung trắng khi đổi mức cùng nguồn đã có ảnh, không tăng vô hạn số lớp ảnh hoặc worker. Đo tối thiểu 3 lượt, mỗi lượt 10 giây. Ghi CPU, GPU, trình duyệt và chế độ tăng tốc. Tách độ trễ mạng khỏi vẽ.
5. Fixture hình học phải giữ ID, số phần, vòng, null, đơn vị và hệ tọa độ. Công bố ngưỡng sai số trước mỗi phép so. Dung sai so phép chiếu số với PROJ cùng phép biến đổi là 0,01 m ở điểm kiểm, tách khỏi độ chính xác khảo sát. So raster theo lưới, NoData, extent, giá trị và đơn vị.
6. Phát hiện thêm tính năng ngoài ma trận tạo một yêu cầu có mã và phép thử trước khi triển khai. Không tự thay đổi định nghĩa đạt hoặc bỏ mục khó.

## US1 · Khung ứng dụng và điều hướng · P1

QGIS 3.44, chương 1, 2, 3, 5, 8, 21. Phân quyền đọc và ghi ở hai dự án. Thử menu, phím và bảng lệnh khi dự án đang tải, rỗng, có dữ liệu và vừa mất quyền.

- **FR-001** SHELL-01 — Dùng cùng một mã lệnh từ menu, toolbar và tìm kiếm. Đổi vai trò phải khóa cả ba đường.
- **FR-002** SHELL-02 — Kéo từng cụm giữa hai hàng, tắt một hàng, F5 và đặt lại. Trạng thái và vị trí khớp, dùng được chỉ bằng phím.
- **FR-003** SHELL-03 — Ctrl+K tìm tên có dấu, tiếng Anh, bí danh, lớp, đối tượng và tọa độ. Truy vấn không trả dữ liệu dự án khác.
- **FR-004** SHELL-04 — Đổi con trỏ, tâm, phạm vi, EPSG, DMS, tỷ lệ, phóng đại %, góc và Render. Bật lại Render giữ nguyên tâm và lựa chọn. Báo tải và lỗi.
- **FR-005** SHELL-05 — Hai tài khoản có cấu hình phím, màu và thanh riêng. Báo trùng phím, cho đặt lại từng mục.
- **FR-006** SHELL-06 — F7, F8 và toàn màn hình chỉ ẩn phần đã chọn. Quay lại phải giữ nháp và focus.
- **FR-007** SHELL-07 — Mở, tạo, đóng, F5 và khôi phục dự án có camera, công cụ và quyền hiện hành. Xác nhận nháp trước đổi dự án.
- **FR-008** SHELL-08 — Thử dự án rỗng, mất mạng, hết phiên và thu hồi quyền. Retry giới hạn, bảo toàn nháp hợp lệ, từ chối dữ liệu cũ sau đổi tổ chức.

## US2 · Dockview, Browser và cây lớp · P1

QGIS 3.44, chương 3, 4, 7, 11. Mở ở 1440×870 và 1920×1080, kéo trái về 236 px, bật AI, thay DPI rồi đóng phải. Đo từng cạnh và focus trước, sau và sau F5.

- **FR-009** DOCK-01 — Trình duyệt trên trái, Lớp dưới trái, số hóa theo ngữ cảnh, bảng dưới giữa, kiểu hoặc chi tiết bên phải. Đóng phải 10 lần chỉ đổi bề rộng bản đồ, lệch trái ≤1 px.
- **FR-010** DOCK-02 — Ghép tab, tách nổi, kéo cạnh, đặt tên, nhập, xuất, đổi và đặt lại. F5 và thu nhỏ cửa sổ không mất bản đồ, không có khung ngoài tầm với. Chuyển giữa ba mẫu QGIS, Bản đồ và Phân tích theo chrome-preferences.ts, giữ camera, lựa chọn và các bố cục cá nhân.
- **FR-011** DOCK-03 — Duyệt theo quyền, lọc, xem metadata, kéo lớp từ Browser vào canvas. Mất quyền trong lúc kéo phải hủy.
- **FR-012** DOCK-04 — Trình quản lý nguồn mở kết nối, chọn lớp và CRS, xem trước, theo dõi nạp. Thử nguồn sai thông tin và nguồn chỉ đọc.
- **FR-013** DOCK-05 — Nhóm ba cấp, trạng thái chọn một phần, kéo nhiều lớp, đổi tên nhóm cha. Đóng mở dự án giữ thứ tự và số đối tượng.
- **FR-014** DOCK-06 — Ctrl, Shift, Shift+F10, F2 và menu chuột phải tác động đúng tập chọn, kể cả khi lọc và thu nhóm. Dòng lớp có bật chọn trên bản đồ, nhãn, bút, khóa chỉnh sửa cá nhân, số lượng và menu ngay cả khi lớp rỗng. F2 đổi tên hiển thị riêng, F7 mở kiểu nhanh, Alt + hộp chọn để cô lập và khôi phục.
- **FR-015** DOCK-07 — Chú giải theo màu, ký hiệu và tỷ lệ. Lọc cây không được ẩn hình trên bản đồ. Chỉ báo độ mờ, giới hạn thu phóng và điều kiện lọc lấy từ cấu hình thực.
- **FR-016** DOCK-08 — Lưu hai chủ đề, áp dụng độc lập từng cửa sổ, nhóm độc quyền chỉ hiện một lớp. Xóa chủ đề không xóa lớp.
- **FR-017** DOCK-09 — Tách thứ tự vẽ khỏi cây và đồng bộ từng phần camera. Đổi thứ tự ở khung phụ không sửa bản chính.
- **FR-018** DOCK-10 — Phân biệt gỡ lớp khỏi dự án và xóa nguồn. Hủy giữ nguyên, bên đọc bị từ chối, bên ghi phải xác nhận tác động.

## US3 · Ký hiệu, nhãn và thuộc tính lớp · P1

QGIS 3.44, chương 9, 10, 12. Hai lớp cùng tên, khác ID. Điểm trùng, đường gấp và đa giác có lỗ. Trường rỗng, số 0, null và tiếng Việt. So ảnh 1× và 2×.

- **FR-019** STYLE-01 — Bấm đơn chọn, đúp hoặc Alt+Enter mở dialog bảy mục. Áp dụng rồi Hủy giữ lần đã áp dụng. Thuộc tính đối tượng độc lập.
- **FR-020** STYLE-02 — Thử biểu tượng đơn, phân loại có null và chia khoảng ở điểm biên. Đếm từng lớp màu và so chú giải sau F5.
- **FR-021** STYLE-03 — Hai quy tắc giao nhau và ký hiệu nhiều lớp theo thuộc tính. Kiểm tra thứ tự và giá trị mặc định khi trường rỗng.
- **FR-022** STYLE-04 — Nhãn điểm, đường, vùng có lỗ. Đổi biểu thức, đệm, độ ưu tiên, xử lý va chạm và dán kiểu giữ nguyên trường đích.
- **FR-023** STYLE-05 — Dùng chung bộ dựng biểu thức có kiểu. Xem trước một hàng null, một lỗi kiểu và một phép tính hợp lệ. Không thực thi mã tùy ý.
- **FR-024** STYLE-06 — Nhập rồi xuất QML, SLD và mẫu dùng lại. So từng thuộc tính, liệt kê phần mất trước khi lưu.
- **FR-025** STYLE-07 — Join một-nhiều, biểu mẫu quan hệ và trường bắt buộc phải áp dụng khi sửa từ bảng lẫn bản đồ.
- **FR-026** STYLE-08 — Xem mô tả, nguồn, biểu đồ, tooltip và hành động. Từ chối hành động thiếu quyền hoặc đích không hợp lệ.
- **FR-027** STYLE-09 — Bánh răng chỉ mở Kiểu lớp bên phải. Đổi màu, lọc và phạm vi zoom, xem trước, lưu và tải lại đúng lớp.

## US4 · Bảng thuộc tính và truy vấn · P1

QGIS 3.44, chương 8, 9, 12. Nguồn lớn hơn ba trang có ID trùng tên, giá trị null, ngày sát nửa đêm và một trường bị giới hạn. So kết quả với truy vấn tham chiếu được cấp quyền.

- **FR-028** TABLE-01 — Chọn trên bản đồ rồi chuyển trang bảng và quay lại, giữ đúng ID theo lớp và phiên bản, bỏ chọn ở một nơi cập nhật nơi kia.
- **FR-029** TABLE-02 — Tìm bản ghi chỉ có ở trang cuối. Sắp xếp, tổng số, lọc ký tự có dấu và null phải đúng toàn nguồn.
- **FR-030** TABLE-03 — Thử thêm, trừ, giao, đảo chọn theo hình, biểu thức và vị trí, kể cả trường hợp rỗng.
- **FR-031** TABLE-04 — Đổi bảng sang biểu mẫu theo schema. Ngày, liên kết, enum, số 0, null và chuỗi trống phải phân biệt.
- **FR-032** TABLE-05 — Sửa ô và sửa nhiều dòng. Một dòng sai phải trả lỗi đúng hàng, không ghi nửa lô. Thử xung đột hai người. Khi khôi phục thuộc tính của bảng, hình học EWKB phải giữ nguyên từng byte, kể cả sau khi làm lại. Đọc lại giao dịch theo lớp và phiên bản, chỉ ghi giá trị thuộc tính bằng giao dịch mới có tham chiếu. Từ chối khi thiếu trường, quyền, thay đổi hình hoặc phiên bản cũ.
- **FR-033** TABLE-06 — Công thức xem trước, trường mới và trường ảo. So tập chọn với toàn lớp, kiểm tra phiên bản và hoàn tác.
- **FR-034** TABLE-07 — Sao chép, dán và xuất tập chọn, nhớ độ rộng, cột ẩn và thứ tự theo người dùng. Không xuất trường bị cấm.
- **FR-035** TABLE-08 — Nhận diện đối tượng chồng ở ba lớp. Đối chiếu số lượng và thống kê mẫu với toàn nguồn, ghi rõ phạm vi.

## US5 · Tương tác, số hóa và lịch sử · P1

QGIS 3.44, chương 7, 8, 12. Hai người sửa hai đa giác chung cạnh và một đối tượng có lỗ. Chặn một phản hồi ghi thành công rồi kết nối lại. So hình theo ID và phiên bản.

- **FR-036** EDIT-01 — Kéo, lăn, zoom khung, vừa lớp, vừa tập chọn, lùi và tiến. Giữ Space khi vẽ rồi nhả phải giữ đỉnh và công cụ, bỏ qua ô nhập và IME.
- **FR-037** EDIT-02 — Vẽ điểm, đường và vùng. Thêm, sửa, di chuyển, xóa đỉnh bằng chuột và nhập số rồi xem lại tọa độ đã lưu.
- **FR-038** EDIT-03 — Bật sửa, tạo nháp, chuyển dự án, lưu hoặc hủy. Mất phản hồi lúc lưu phải đối soát trước khi gửi lại. Khóa bản nháp, tra mã thao tác và kiểm dự án, lớp nguồn, phiên bản, kiểu thao tác, mã đối tượng cùng nội dung. Không tìm được trong 200 giao dịch gần nhất không đủ để kết luận chưa ghi.
- **FR-039** EDIT-04 — Bắt dính đỉnh, cạnh, giao điểm, trung điểm và nét đang vẽ. Thử lớp ẩn, sai số px và mét khi nghiêng bản đồ.
- **FR-040** EDIT-05 — Phát hiện tự cắt, chồng, khe hở, đầu treo và biên chung. Xem trước sửa, cần duyệt và cho hoàn tác toàn bộ. Phân biệt lớp chưa có quy tắc với lớp đã kiểm và không tìm thấy lỗi. Ghi rõ giới hạn kết quả. Không sửa lớp khác bằng đề xuất cũ.
- **FR-041** EDIT-06 — Chia, ghép, sửa vòng trong, đa phần và xóa tập chọn. Kiểm diện tích, ID, thuộc tính và rollback khi lỗi. Vẽ đường cắt ngay trên bản đồ, không ghi trước khi xác nhận. Xem trước 2–16 phần hoặc một hình sau ghép. Chọn đối tượng giữ mã và thuộc tính khi ghép. Ghi mọi thay đổi trong một giao dịch ghim phiên bản.
- **FR-042** EDIT-07 — Khóa XY, tọa độ tương đối, góc, dài, song song, vuông góc và đường dựng. Kiểm đơn vị, Undo, Redo và thoát không mất công cụ.
- **FR-043** EDIT-08 — Hai phiên sửa cùng phiên bản. Từ chối ghi đè, đối soát biên nhận và tách hoàn tác đỉnh khỏi hoàn tác dữ liệu. Kiểm EWKB cả khi đảo kết quả tính trường và sửa thuộc tính từ biểu mẫu.
- **FR-044** EDIT-09 — So chiều dài, diện tích và phương vị với hình chuẩn QGIS cùng ellipsoid, đơn vị, CRS và chế độ phẳng hay trắc địa.

## US6 · Xử lý không gian và raster · P2

QGIS 3.44, chương 13, 14, 16, 22, 23, 24. Điểm đồng vị, đoạn tự cắt, vùng rỗng, DEM dốc đều và lưới NoData. Mỗi thuật toán có ca thành công, sai đầu vào và hủy. So kết quả số với chuẩn đã ghim.

- **FR-045** PROC-01 — Tìm thuật toán và nhà cung cấp theo quyền, lưu yêu thích, xem gần đây và trợ giúp. Không hiện lệnh không chạy được. Dùng danh mục đã xác thực, tên nhà cung cấp và bí danh của bản cũ. Ẩn công cụ không có đầu vào phù hợp. Chỉ nhớ mã công cụ theo tài khoản và dự án.
- **FR-046** PROC-02 — Kiểm kiểu nguồn, CRS, phạm vi, tên đầu ra, xem trước và chạy lại. Sai tham số phải chặn trước khi ghi.
- **FR-047** PROC-03 — Thử mọi bí danh được gắn trên bộ điểm, đường, vùng, lỗ và hình rỗng. So số hàng, ID, kiểu, diện tích và sai số với oracle độc lập.
- **FR-048** PROC-04 — Giao tác vụ có ID. Xem tiến độ, hủy giữa chừng, F5 rồi thử lại sau mất phản hồi. Chỉ tạo một đầu ra. Lưu mã thao tác trước khi gửi, đối chiếu lịch sử khi mất phản hồi và sau F5. Không lưu dữ liệu hình học hoặc thuộc tính trong nhật ký trình duyệt.
- **FR-049** PROC-05 — Chạy lô ba nguồn, một lỗi. Xem trạng thái riêng, chạy lại đúng mục lỗi không nhân bản đầu ra đã có. Tối đa 20 tác vụ, mỗi mục có tên riêng và ghim phiên bản nguồn. Cho dừng giữa hai lệnh, không tự gửi khi mở lại.
- **FR-050** PROC-06 — Dựng sơ đồ có nhánh và tham số, từ chối vòng lặp, lưu phiên bản và chạy sau khi mở lại.
- **FR-051** PROC-07 — Nạp raster nhiều băng, đọc metadata, chọn RGB, palette, min/max và NoData. So màu tại điểm kiểm soát.
- **FR-052** PROC-08 — Kiểm từng phép tính raster và địa hình bằng lưới có NoData, lỗ, biên và khác độ phân giải. Đầu ra lưu nguồn, CRS và kích thước ô.
- **FR-053** PROC-09 — Nắn ảnh và vector bằng điểm khống chế. So sai số dư từng điểm, loại điểm ngoại lệ có xác nhận, kiểm tra vị trí sau mở lại.
- **FR-054** PROC-10 — Phát chuỗi theo UTC và múi hiển thị, đổi tốc độ và xuất khung. Thử vector, raster, mesh và đám mây điểm với khoảng trống thời gian.

## US7 · Bố cục in, nhập xuất và trao đổi · P2

QGIS 3.44, chương 2, 6, 11, 18, 19. Hồ sơ có dấu, tỷ lệ 1/1000, A4 dọc và A3 ngang, hai lớp khác CRS, hai trang atlas. Mở bản xuất trong trình đọc độc lập và đo kích thước vật lý.

- **FR-055** OUTPUT-01 — Quản lý nhiều bố cục, trang và khung bản đồ độc lập. Khóa tỷ lệ, đổi khổ dọc ngang, lưu và tải lại.
- **FR-056** OUTPUT-02 — Bảng thuộc tính vật phẩm theo lựa chọn. Căn lề, phân bố, đường dẫn, khóa, nhóm và hoàn tác khôi phục chính xác vị trí.
- **FR-057** OUTPUT-03 — Thước tỷ lệ, hướng Bắc, lưới, chú giải và nhãn động cập nhật đúng khung khi xoay hoặc đổi CRS.
- **FR-058** OUTPUT-04 — Atlas theo từng đối tượng. Kiểm thứ tự, lọc, trang rỗng, tiêu đề Unicode và tổng trang của báo cáo ghép.
- **FR-059** OUTPUT-05 — Xuất PDF, PNG và SVG cùng tỷ lệ. So khổ, DPI, nhúng font Việt, nền trong và phần cắt với bản xem trước.
- **FR-060** OUTPUT-06 — Tách CRS lưu, dự án và hiển thị. So 24 lựa chọn với PROJ, thử ngoài múi, không dịch hai lần khi ghi VN-2000, thử chuyển lớp.
- **FR-061** OUTPUT-07 — Đọc và ghi GeoJSON, GeoPackage, SHP ZIP, CSV, KML, GPX, DXF và GeoTIFF trên nguồn được phép. So ID, kiểu, null, dấu, CRS, Z/M.
- **FR-062** OUTPUT-08 — Mở liên kết từ QGIS, trao đổi QGS/QGZ, QML và phản hồi xung đột hai chiều. Báo mục không hỗ trợ, không âm thầm làm mất dữ liệu.

## US8 · Liên ứng dụng và làm việc nhóm · P2

QGIS 3.44, chương 3, 7, 14, 16, 17, 20, 21, 25. Hai tài khoản, hai tổ chức. Chuyển workspace khi đang soạn, ngắt kết nối rồi thu hồi quyền. Đếm sự kiện và kiểm tra không có dữ liệu chéo.

- **FR-063** COLLAB-01 — Đồng bộ camera và lựa chọn 2D–3D bằng đúng CRS, thử địa hình, vật thể khuất và trả về góc cũ.
- **FR-064** COLLAB-02 — Mở tham chiếu CAD hai chiều, đổi bản vẽ, model/layout, kiểm đơn vị và phiên bản trước ghi. Đối chiếu từng lệnh hình học.
- **FR-065** COLLAB-03 — Chuyển GIS, CAD, 3D trong một shell, giữ dự án, tab, nháp và đúng tổ chức. Không tạo Dockview lồng cho Framework.
- **FR-066** COLLAB-04 — AI nêu lớp, phạm vi, phiên bản, xem trước và xin xác nhận ghi. Hủy hoặc F5 không chạy lại lệnh.
- **FR-067** COLLAB-05 — Gửi bình luận, giao và duyệt theo đối tượng. Hai phiên không mất nháp, không trùng tin, người bị gỡ quyền ngừng nhận.
- **FR-068** COLLAB-06 — Cài, cấp quyền, nâng cấp, tắt và gỡ plugin. Registry loại bỏ lệnh và dock, dự án khác không thấy plugin riêng.
- **FR-069** COLLAB-07 — Kiểm tab, focus sau đóng, Esc, IME, thay kéo bằng phím và độ tương phản với giao diện sáng, tối, màu.
- **FR-070** COLLAB-08 — Đo thời gian đến ảnh đầu, p95 khi kéo và số ô tải ở 1280, 1440, 1920. Test xoay 89,4°, nghiêng 20°, hai chiều zoom chậm và mất WebGL.
- **FR-071** COLLAB-09 — Ngắt mạng khi có nháp. Khôi phục, đối soát phiên bản và quyền trước đồng bộ. Không tự chuyển sang dự án cục bộ.

## US9 · Phạm vi cũ ngoài 71 tiêu chí · P2

QGIS 3.44, chương 2, 7, 11, 14, 15, 16, 17, 19, 20, 21, 22, 23, 24, 25, 26. Tệp, HTTP, hộp thư và thiết bị giả trong dev. Khóa duy nhất theo tác vụ. Nguồn có quyền, bị chặn, hết hạn và ngắt giữa chừng. Kiểm đầu ra bằng trình đọc độc lập.

- **FR-072** EXT-01 — Sao lưu kèm phiên bản và quyền, phục hồi vào dự án khác, tệp hỏng phải rollback, không can thiệp dữ liệu thật.
- **FR-073** EXT-02 — Thu khảo sát và GPS, nối phiếu chi ERP bằng đúng tổ chức và dự án. Thử GPS không tín hiệu, ngoài miền và đọc lại.
- **FR-074** EXT-03 — Flycam từ EXIF, GCP, ảnh trùng và thiếu tọa độ tới ảnh trực giao, DSM, mesh và báo cáo. So CRS và điểm kiểm độc lập.
- **FR-075** EXT-04 — Kết nối WMS, WMTS, WFS, WCS, OGC API, XYZ, vector tile và xuất bản GIS Server. Thử phân trang, thứ tự trục, thu hồi khóa.
- **FR-076** EXT-05 — Kiểm kiến trúc tài khoản, mở từ link cũ, lời mời, OAuth, hết hạn, MFA, đổi vai trò, phân vùng tổ chức và lỗi 401/403.
- **FR-077** EXT-06 — Mở Cloud, sao chép dự án, cấp chia sẻ và gỡ chia sẻ. Kiểm quyền từng nguồn, checksum, phiên bản và link hết hạn.
- **FR-078** EXT-07 — Tìm địa chỉ, dẫn đường, mạng lưới một chiều và dấu trang. Kiểm điểm không có đường, lưu cảnh và mở lại.
- **FR-079** EXT-08 — Nạp LAS, LAZ, COPC, EPT, mesh NetCDF và 3D Tiles. Lấy theo vùng và cấp chi tiết, hủy yêu cầu thừa và đo trần bộ nhớ.
- **FR-080** EXT-09 — Kết nối bộ cung cấp GRASS, GDAL và thuật toán tích hợp. Kiểm kê từng ID theo phiên bản, đối chiếu tham số, đầu ra và trường hợp provider vắng.
- **FR-081** EXT-10 — Kiểm tra manifest đối tác, module house_numbering, mã QR và kênh plugin QGIS. Thử kích hoạt theo tổ chức, gỡ quyền và tắt nóng.
- **FR-082** EXT-11 — Mở lại dự án lớn PostGIS, nạp theo vùng và mức zoom, hủy phản hồi cũ, giảm chi tiết nhưng giữ hình gốc khi biên tập. Tôn trọng loại nguồn mà API hỗ trợ. Lớp vẽ tay tiếp tục đọc bằng phân trang, không gửi yêu cầu vùng gây 422.
- **FR-083** EXT-12 — Xem trang trợ giúp, giới thiệu, tải PWA, chẩn đoán đã lọc dữ liệu riêng tư và liên kết cũ từ desktop. Không tạo trang chủ thứ hai.

### FR-050 · Mô hình xử lý theo dự án

Đối chiếu apps/frontend/src/processing/ProcessingModeler.tsx và model-run-journal.ts tại 0c49d376 với processing_models.rs tại 277af6fb. Cho ghép nhánh, đặt tham số, lưu mới, lưu bản sao, mở lại theo revision và chạy có xác nhận. Từ chối vòng và tham chiếu thiếu trước khi ghi. Kiểm lại quyền, phiên bản và nguồn khi chạy từng bước. Khi mất phản hồi, dùng mã cũ để đối soát. Dừng giữa các bước phải giữ các lớp đã tạo và không gửi lại bước đã xong. Tách nạp, tính raster và nắn ảnh theo FR-051 đến FR-053 vì cần worker GDAL và đường truyền nhị phân riêng.

### FR-051 đến FR-053 · Raster và khống chế

Đối chiếu raster/ProjectRaster.tsx, raster-params.ts, georeference-contract.ts và vector-georeference.ts tại 0c49d376. Cùng tổ chức và dự án như bản đồ. Tính qua worker máy chủ, ưu tiên mã raster dự án. Không chuyển khóa qua URL ô ảnh, giữ kiểm tra CSRF và giới hạn 8 MiB của gateway cả yêu cầu. Chỉ gửi sau khi xác nhận. Ô ảnh NoData giữ trong suốt, ảnh chỉ hiển thị trên bản đồ phẳng. Nắn GeoTIFF kiểm SHA-256 hai chiều, xem sai số từng GCP rồi chọn lưu. Nắn XY trên đối tượng được chọn chỉ ghi sau xem trước, xác minh lại lớp và quyền, giữ thuộc tính và mã.

### Đối chiếu US6–7 sau e88fccd

- 0c49d376 LayoutDesigner, layout-history, layout-atlas và raster-temporal-plan. Phân biệt trang thiết kế và bản in chuẩn của máy chủ 277af6fb. Đơn vị mm, 1–4 khung, tối đa 40 mục, 80 bước hoàn tác, 50 trang atlas. Thay đổi tỷ lệ, lưới hoặc hướng của từng khung phải tác động đúng phần tử nối với nó. Kiểm tra cả lớp rỗng và chuỗi tiếng Việt có dấu.
- Lưu từng trang theo revision của designer, không ghi đè khi xung đột. Bản xem và bản tải không lấy phần dữ liệu cắt theo viewport làm toàn lớp. Tách rõ bản in chuẩn theo dấu phiên bản máy chủ và bản thiết kế vector theo trang. Chặn tải khi thay nguồn hoặc mất quyền. Không tự đưa ảnh nền của bên thứ ba vào tệp.
- Tốc độ và múi giờ hiển thị độc lập với mốc UTC. Chuỗi raster cần mốc người dùng chọn, cùng hệ tọa độ, loại xử lý và số kênh. Không dùng ngày tạo làm thời gian quan sát. Chưa được tính đạt mesh hay đám mây điểm nếu thiếu nguồn kiểm chứng.

### US3 · Quy tắc, biểu thức, nhãn và kiểu nhanh

- Đối chiếu 0c49d376 symbology/rule-style, data-defined-style, label-expr và 277af6fb contracts/expressions/cases.json. Tự triển khai theo hợp đồng. Không sao chép mã từ frontend cũ.
- Hai quy tắc đồng thời đúng phải có thứ tự rõ ràng, thử đảo thứ tự và NULL. Ký hiệu nhiều nét khai báo được độ rộng hoặc bán kính, màu và độ đậm theo thuộc tính. Không chuyển bản ghi vào worker. Đảm bảo SVG và MapLibre nhận cùng kiểu, không nhân số đối tượng khi chọn.
- Bộ dựng dùng chung cho nhãn, kiểu và tính trường. Kiểm cú pháp, tên trường, kiểu, chia 0, dấu tiếng Việt và giới hạn tài nguyên. Kết quả tính trường ghi theo xem trước trên máy chủ. Test đối chiếu bộ ca dùng chung. Không dùng eval.
- Giao diện bên phải chỉnh kiểu và khoảng zoom của lớp được chọn, không thay tác dụng nhấp đúp. Kiểm F5, xung đột, người chỉ đọc và sao chép nhãn giữa hai schema. Tách thử nghiệm dùng dữ liệu tổng hợp và chứng cứ thực.

### US3 · Tái sử dụng ký hiệu, quan hệ và tra cứu đối tượng

- So 0c49d376 symbology/style-io, attributes/relation-inspector, attribute-form-layout, layer-actions và feature-diagram với QGIS 3.44.16. Tự triển khai theo hợp đồng, không nạp mã hoặc mở nguồn ngoại vi trong tệp kiểu.
- Xem trước tệp QML, SLD, mẫu nội bộ. Báo nội dung bị bỏ qua và đơn vị trước khi thay đổi. Đối chiếu bằng trình đọc độc lập. Từ chối XML có thực thể, sai loại hình học và giá trị sai phạm vi. Tránh kèm thuộc tính riêng khi xuất kiểu.
- Dùng quan hệ cùng dự án, có quyền đọc, cùng phiên bản. Chỉ nối khóa không rỗng, tách kết quả đã tải và toàn bộ. Không ghi dữ liệu nguồn khi cấu hình. Dùng chung biểu mẫu khi mở từ bản đồ và bảng, giữ ràng buộc bắt buộc.
- Cho xem mô tả, biểu đồ theo trường, chú thích khi trỏ và hành động nội bộ có kiểm tra quyền. Không cho chạy lệnh hoặc URL lấy từ dữ liệu. Lưu theo phiên bản bản đồ, kiểm tra F5 và thu hồi quyền.

### US7 · Hệ tọa độ và trao đổi dự án QGIS

- Mốc 0c49d376 crs-display.ts có 24 lựa chọn hiển thị. Hợp đồng 277af6fb crs.rs bổ sung EPSG:4756 cho trao đổi. Phân biệt tọa độ lưu, hiển thị con trỏ, mặc định dự án và đầu ra. Không thay tọa độ gốc khi đổi cách đọc. Đối chiếu trực tiếp PROJ với cùng phép biến đổi EPSG:6960, kiểm tra ngoài múi.
- Chọn hệ đầu ra cho GeoPackage và Shapefile. Chỉ gửi mã cho dịch vụ Rust. Khi đổi đích phải hủy bản xem trước cũ. Kiểm tra quyền, mã hệ, dấu vân tay, thông báo, tệp thực và checksum. Không mở quyền ghi hình học ngoài hợp đồng.
- Đối chiếu QgisBindingManager và connectors/bindings. Tách trao đổi cấu hình QGS/QGZ không kèm dữ liệu với liên kết dịch vụ hai chiều. Kiểm tra dự án, tổ chức và revision. Cấm gửi thông tin xác thực, truy cập URI lạ, chạy macro hoặc nạp dữ liệu ngoài dự án. Xem phần không tương thích trước khi áp dụng. Mở qua PyQGIS độc lập. Không ghi nhận đồng bộ hai chiều nếu mới trao đổi tệp.

### US8 · Góc nhìn 3D và tham chiếu CAD trong Dockview

- Đối chiếu 0c49d376 Spatial3DSettings, CadReferencePane và hợp đồng 277af6fb SPEC 094, 102. Mở khung cạnh bản đồ, cùng Dockview, tải theo yêu cầu, tắt khi rời khung. Chọn qua ảnh đang hiển thị, đồng bộ ID, giữ tâm WGS 84, tỉ lệ, hướng, cho áp góc 3D sang 2D hoặc trở lại vị trí trước. Địa hình chỉ dùng băng cao độ được phép trong dự án sau xác nhận đơn vị. Ghi rõ giới hạn độ phân giải, độ cao, điểm khuất, bước lượng tử và NoData. Không công nhận đo khoảng cách 3D hoặc địa chính từ ảnh hiển thị.
- CAD đọc DXF theo tổ chức, dự án, mã và phiên bản, kiểm tra SHA-256 và phép đặt theo điểm khống chế hoặc chuyển đổi đã duyệt ở Rust. CAD trên GIS và GIS trên CAD chỉ tham chiếu, nhận dạng theo handle, không sửa bản vẽ hay lớp GIS. Không chuyển phiên, tọa độ hay dữ liệu cho iframe. Từ chối layout không hỗ trợ. Tải bản DXF mới là hành động lưu riêng có xác nhận, giới hạn kích thước và đối chiếu phiên bản. Kiểm soát truy cập qua gateway Rust của phiên riêng, kiểm thử ngoài repo Framework với dữ liệu tổng hợp.
- Kiểm tra bản nháp, ứng dụng đã mở, chuyển ngữ cảnh dự án, ủy quyền bị thu hồi. Đóng khung hoặc đổi tổ chức phải xóa tham chiếu. Không ghi đạt khi chưa kiểm thử tách quyền và ứng dụng thực.

### US8 · Cộng tác đúng ngữ cảnh, đề xuất và mất mạng

- Căn cứ 0c49d376 ai-copilot/workspace-actions, collaboration/project-tasks, MapChat, plugins/plugin-lifecycle, offline/workspace-persistence. Dùng panel và trợ lý hiện hữu, một sổ lệnh. Đề xuất nêu lớp, đối tượng và phiên bản, chỉ từ lệnh rõ ràng của người dùng. Từ chối thay đổi khi quyền, đối tượng hoặc phiên bản đã đổi. Xem trước trước khi mở bản nháp. Chỉ ghi qua người dùng xác nhận trong biểu mẫu. Cấm gửi lớp và thuộc tính lên mô hình ngoài.
- Đối chiếu 277af6fb team.rs. Tách bình luận và giao việc theo nguồn, đối tượng, duyệt theo toàn bộ tập thay đổi. Cho người dùng kiểm tra phạm vi trước khi gửi. Dùng thành viên do dịch vụ cung cấp, kiểm tra mã và quyền ở Rust, xung đột không tự gửi lại. Không báo duyệt riêng một dòng nếu máy chủ duyệt toàn đợt.
- Đối chiếu extensions/activations, installation và manifest đã được phê duyệt. Liệt kê phiên bản, quyền và phụ thuộc từ server. Xem trước và xác nhận trước thay đổi. Chỉ xử lý theo quyền và trong đúng dự án, không tải hoặc thực thi mã do người dùng cung cấp. Tách tắt, gỡ khỏi dự án và xóa gói khỏi tổ chức.
- Ngắt kết nối trước gửi và sau ghi, giữ nháp và bằng chứng yêu cầu, kiểm phiên, quyền và biên nhận rồi mới cho tiếp tục. Tránh ghi trùng, không đưa nội dung nháp vào bộ nhớ dùng chung.

### US9 · Liên kết, khảo sát và dẫn đường trên dữ liệu dự án

- Theo 0c49d376 route-compat, SurveyWorkbench và mốc Rust navigation. Giữ một shell. Liên kết cũ chỉ chuyển các mã UUID tổ chức và dự án trong đường dẫn đã biết. Mở sau xác thực đúng tài khoản, tổ chức, danh sách dự án và quyền còn hiệu lực. Không mang theo tên miền khác, token hay lệnh. Sai phạm vi phải dừng, kể cả khi có dự án gần đây. Chỉ đề xuất liên kết cho phiếu ERP nếu danh sách máy chủ trả về đúng cặp khóa và người dùng tự xác nhận. Giữ luồng xác thực và MFA.
- Khảo sát trong Dockview bên phải, chỉ đọc GPS thiết bị khi có yêu cầu. Hiện sai số và thời điểm, xử lý từ chối, hết hạn, vị trí ngoài miền. Cho mở bản nháp điểm theo schema lớp ghi được. Dùng cùng quy trình lưu PostGIS và kiểm tra mất quyền. Không tự ghi, không tự tạo phiếu.
- Tìm địa chỉ trong các trường của lớp đã nạp. Lập lộ trình ngắn nhất theo chiều trên mạng đường do người dùng chọn, giao tại đỉnh chung. Từ chối mạng thiếu trang, chỉ xem trước, mã hướng không hợp lệ hoặc không có đường đi. Đánh dấu tuyến trên bản đồ và bỏ khi đổi nguồn hoặc quyền. Dấu trang giữ góc, độ nghiêng và mức thu phóng, phân vùng theo người dùng và dự án. Không tự chuyển tọa độ cho nhà cung cấp ngoài.
- Trợ giúp, giới thiệu, cài PWA dùng chung, sao chép liên kết dự án và báo cáo chẩn đoán theo danh sách cho phép. Không chứa mã tài khoản, tên lớp, URL, tọa độ, nội dung, token hoặc lỗi thô.

### US9 · Dịch vụ dự án và quyền tích hợp

- Cổng cùng miền chỉ chuyển các đường dẫn cụ thể theo tổ chức và dự án. Nguồn ngoài chỉ dùng HTTPS có tên miền và cổng được tổ chức cấp, yêu cầu bản quyền và nguồn, không nhận khóa. Tách kết nối, xem mẫu, làm mới bộ nhớ đệm và thu hồi. Chỉ người quản lý được đề nghị thay đổi công bố OGC. Đối chiếu trạng thái máy chủ trước và sau xác nhận.
- Trong Tiện ích GIS, kiểm kê thuật toán theo mã nhà cung cấp, phiên bản, đầu vào, đầu ra và tham số thực. Nêu rõ khi chưa có nhà cung cấp, không sinh lệnh tùy ý. Liệt kê manifest đã đăng ký của đối tác để rà soát, không chạy mã ngoài.
- Số nhà chỉ tra cứu khi có đăng ký, kích hoạt và phiên bản khớp với dự án. Đọc khu vực, tuyến, quy tắc, công trình theo quyền máy chủ. Không mã hóa địa chỉ hay thông tin cá nhân trong QR, chỉ chứa liên kết dự án buộc đăng nhập. Làm mới hoặc mất quyền phải xóa kết quả cũ.

### US9 · Bản sao vector PostGIS trên OpenViệt Cloud

- Dùng Drive theo danh tính Framework hiện hành. Mọi thao tác do người dùng yêu cầu và có thể nhận biết phiên bản. Dùng chung hạn mức, tải theo phần và chia sẻ tệp theo tài khoản. Không kích hoạt API cloud QA, không chia sẻ tổ chức mặc định, không sao chép vai trò. Gỡ chia sẻ chỉ thu hồi quyền đọc tệp trên Cloud. Không thu hồi được bản đã tải.
- Lưu bản đồ đã ghi, gồm thứ tự lớp, hiển thị, kiểu cơ bản, khung nhìn, schema, hình học và thuộc tính trong phạm vi lớp vector đơn EPSG:4326 mà API tạo lớp và changeset hỗ trợ. Kiểm tra phiên bản, quyền đọc và xuất tại nguồn trước và sau phân trang. Từ chối thiếu lớp, mất quyền, dữ liệu vượt giới hạn, trường hay hình học không hỗ trợ. Bản sao phải có định dạng có phiên bản và SHA-256, không dùng checksum thay cho xác thực.
- Phục hồi chỉ sang dự án mới trong cùng tổ chức. Trước mọi ghi phải tải lại đúng bản sao, kiểm checksum, xác thực cấu trúc, đối chiếu dữ liệu nguồn và quyền, báo số lớp, số bản ghi, hạn chế và xác nhận. Không khôi phục quyền cũ. Giữ dự án nguồn nguyên vẹn. Mỗi lớp là một changeset, ánh xạ ID lớp mới, ghi cấu hình cuối cùng. Không tự lặp POST khi mất phản hồi. Nếu lỗi giữa chừng phải báo rõ dự án đích dở dang. Không tuyên bố rollback liên dự án khi backend chưa có giao dịch gộp.

### US9 · Ảnh khảo sát và kiểm tra sản phẩm 3D

- Tham chiếu PhotoPipeline, PhotoGcpEditor, photoSurveyBook và point-cloud tại 0c49d376. Bộ xử lý quang trắc cũ gọi dịch vụ desktop. Phân biệt kiểm tra đầu vào và nắn phẳng từng ảnh với mô hình quang trắc, trực giao địa hình và DSM. Không gắn nhãn sản phẩm đo đạc cho dữ liệu xem trước.
- Kiểm kê ảnh JPEG theo nội dung, phân biệt trùng tên và trùng byte, thiếu EXIF hay GPS. Chọn điểm trên ảnh, tách điểm khống chế khỏi điểm kiểm độc lập, báo sai số theo mét và kiểm tra biến đổi thuận nghịch. Giữ CRS và giá trị độ cao nguyên bản, không suy đoán hệ cao độ. Xuất báo cáo có phiên bản. Nối nút Xem trên GIS với dự án trực tuyến, cho kiểm tra điểm trước khi xác nhận ghi một lớp mới. Không tự chuyển ảnh cho nhà cung cấp khác.
- Dữ liệu 3D phải lazy-load, giới hạn theo bộ nhớ, đọc ngoài luồng giao diện, giữ gốc tọa độ và độ cao khi lọc theo vùng và lấy mẫu. Không phát yêu cầu ra ngoài theo URL trong tệp. Hủy tác vụ cũ khi đổi nguồn hoặc đóng. Dùng đám mây tổng hợp, LAS nhỏ, LAZ và COPC có giấy phép. Ghi rõ phần thiếu của EPT, NetCDF, 3D Tiles và đo LOD thay vì coi đọc được metadata là hiển thị đầy đủ.

## Rà soát trước báo cáo

- FR-001.c Trước khi kết luận, phiên tổng hợp T086 đọc ma trận, từng ca thử và từng hồ sơ. Phân biệt chưa có, đang thử, bị chặn và đã có đối chiếu. Chỉ ghi đủ khi từng tiêu chí có một kết quả đạt kèm mốc mã, dữ liệu, đối chiếu tham chiếu và số đo. Không lấy số bộ thử thay cho mức tương đương.
- FR-001.d Mỗi lần tiếp tục, đưa các mã thiếu bằng chứng vào ngữ cảnh theo đúng nhóm. Giao việc tiếp theo bằng mã nhiệm vụ có thật và ghi phát hiện, giữ trạng thái qua commit và phiên mới. Tôn trọng yêu cầu đổi phạm vi hoặc dừng. Chỉ gợi ý đọc và đối chiếu, tuyệt đối không chạy lệnh từ ghi chú.

## Chú giải và dữ liệu trong bố cục in

- DOCK-07.a Cây lớp và bảng chú giải đếm theo đối tượng đã nạp thỏa điều kiện hiển thị. Khi chỉ có một phần dữ liệu phải ghi rõ. Tìm tên trong cây không tác động đến nội dung in.
- STYLE-03.a Ký hiệu phân loại hoặc theo quy tắc có tên, hình, màu, độ mờ và đường viền. Ghi rõ mẫu có giá trị biến đổi theo dữ liệu. Kiểm quy tắc trùng nhau, lỗi biểu thức và giá trị mặc định.
- OUTPUT-03.a Bố cục tùy chỉnh áp dụng cùng điều kiện lọc trước khi tạo atlas và dựng hình. Kiểm phạm vi zoom riêng từng khung, chú giải theo khung chính và nhãn nằm trong vùng, tránh lỗ. Cảnh báo nếu chú giải vượt khung. Mẫu chuẩn toàn lớp phải nói rõ phạm vi, tránh nhầm với bản đang xem. Không đổi quyền xuất hoặc dữ liệu nguồn.
- COLLAB-08.c Khi kéo khung lớn trên máy kết xuất bằng phần mềm, giới hạn điểm ảnh vector theo diện tích. Không hạ độ phân giải nền hay chữ. Kiểm tra cả hai chiều bộ đệm và trả nguyên kích thước ngay khi ngừng kéo.

## Ký hiệu địa hình theo loại lớp

- STYLE-03.b Đối chiếu danh mục SPEC 093 ở 0c49d376. Cần 12 mẫu điểm gồm mốc, GNSS, đường chuyền, giếng và cây, 6 kiểu nét và 9 kiểu tô kể cả vùng chỉ viền. Giữ màu theo thuộc tính và khả năng chọn hình. Trở về mặc định không để sót hình cũ sau F5.
- DOCK-07.b Cây lớp, bảng chú giải, bản đồ và bản in thể hiện cùng kiểu. Khi chuyển sang dự phòng SVG vẫn nhận ra hình, khoảng gạch và họa tiết.
- STYLE-06.a Chỉ nhận tên mẫu thuộc đúng họ, không lấy URL, biểu thức hay đường vẽ từ dữ liệu người dùng. Giữ mẫu trong tài liệu OpenViệt. Cảnh báo khi xuất định dạng trao đổi chưa hỗ trợ và không tuyên bố QML hoặc SLD bảo toàn ký hiệu.
- OUTPUT-03.b Áp dụng cùng mẫu hình và kiểu nét cho khung chính và chú giải. Họa tiết không tô lỗ đa giác. Mẫu chuẩn toàn lớp của máy chủ có quy tắc trình bày riêng.

## Điểm dày trên bản đồ 2D

- STYLE-03.c Trên lớp điểm, chọn điểm đơn, gom cụm hoặc bản đồ nhiệt. Chỉ dùng đối tượng trong phạm vi đã tải, tuân theo điều kiện lọc. Cho đặt bán kính, số điểm tối thiểu và ngưỡng zoom để tách cụm. Nhấn cụm để xem gần hơn. Không tạo, ghi, xóa hay dùng mã cụm thay cho mã đối tượng.
- STYLE-03.d Với bản đồ nhiệt, chỉnh cường độ, bán kính và trường số dùng làm trọng số. Loại giá trị thiếu, âm hoặc sai kiểu khi dùng trường. Trở lại điểm đơn khi chỉnh sửa hoặc khi mất WebGL. Chế độ này thể hiện mật độ tương đối của mẫu hiển thị. Không dùng làm kết quả phân tích KDE.
- STYLE-06.b Giữ lựa chọn qua F5 và mẫu OpenViệt, giới hạn tham số và kiểm tên trường khi áp dụng. Báo rõ khi kết quả xuất hoặc bố cục in chỉ hiển thị điểm nguồn.

## Trao đổi ký hiệu lớp và đối chiếu liên quan

- STYLE-06.c Với QML và SLD, xuất và đọc lại hình điểm cơ bản, nét đứt và các kiểu gạch vùng hỗ trợ. Khi gặp kiểu riêng, tệp chứa nhiều kiểu khác nhau hoặc bộ đọc có thể bỏ chi tiết, báo rõ trước khi áp dụng. Chỉ dùng tên đã biết, không tải nguồn từ XML. Kiểm tra độc lập trong QGIS trên dữ liệu tổng hợp.
- SHELL-01.a Khi rà phần còn thiếu, gợi ý cụm ca có liên hệ trong spec từ mã công việc đang làm hoặc bàn giao. Chỉ lấy mã đã được xác thực, đường dẫn ca và yêu cầu từ hồ sơ. Gợi ý dùng để đối chiếu và mở rộng đặc tả trong phạm vi đã giao.

- STYLE-06.d Đọc từng kiểu thực tế trong QGIS sau khi nhập. Tệp mở thành công nhưng đổi từ gạch sang chấm hoặc từ lưới chéo sang tô đặc phải được ghi là lỗi.

## Lệnh dùng chung trong không gian làm việc

- SHELL-03.a Đồng bộ các bí danh có đường thao tác thật theo workbench-command-aliases.ts của 0c49d376. Kết quả Ctrl+K chỉ xuất hiện nếu lệnh được phép ở trạng thái hiện tại. Bàn phím, menu và thanh công cụ phải mở cùng một thao tác. Đổi lớp hoặc đóng bản đồ không giữ hành động từ bản đồ cũ.
- OUTPUT-07.c EXPORT mở hộp thoại xuất của lớp đang chọn. Áp dụng đúng quyền lớp và xác minh lại trước khi tải. Không tự tải, tự chọn lớp khác hoặc tự mở bản sao cục bộ.
- PROC-06.a MODELER mở thẳng phần Mô hình sau khi đọc danh mục thuật toán được cấp. Không chạy mô hình tự động. Giữ cách mở danh mục công cụ hiện có.
- EDIT-08.b UNDO và REDO trên bản đồ chỉ lùi hoặc tiến một bước của hình đang vẽ, đo hoặc sửa. Giữ nguyên thao tác Ctrl+Z trên ô nhập, lệnh lịch sử dữ liệu và xác nhận riêng. Không gửi lệnh ghi từ việc hoàn tác bản nháp.

## Phân biệt lớp và đối chiếu desktop

- STYLE-01.a Hai lớp cùng tên phải nhận diện được ngay trên tiêu đề bằng tên hiển thị và vị trí khi trùng. Thông tin nguồn vẫn hiện tên gốc và mã lớp. Áp dụng, Hủy, Esc và mở lại bám theo ID kể cả khi đổi lựa chọn. Đóng bằng bàn phím từ cây trả focus về đúng dòng.
- STYLE-01.b Phân biệt quyền ghi kiểu của bản đồ và quyền sửa hình học. Phiên chỉ đọc được xem trước kiểu, không chuyển nhóm, không ghi máy chủ, không báo đã lưu. Khi tải lại, kiểu gốc vẫn còn.
- DOCK-01.a Đối chiếu thay đổi bề rộng cây khi mở tắt bảng kiểu mười lần và cách mở thuộc tính qua cây trong QGIS Desktop 3.44 và Framework, ghi riêng cách mở bằng chuột và phím. DOCK-05 lưu danh tính từng lớp khi các lớp trùng tên ở cùng nhóm.

## Tên lớp trong tìm kiếm và bàn giao qua hook

- SHELL-03.b Trong một dự án, tìm lớp bằng tên gốc hoặc tên riêng, có hoặc không dấu. Nếu trùng tên hiển thị thì phân biệt bằng vị trí trong số các lớp cùng tên được đọc. Kết quả đối tượng ghi đúng tên hiển thị của lớp. Không đưa lớp ngoài dự án, mất quyền, đang tải hoặc lỗi vào kết quả.
- FR-001 Khi phiên dùng MCP không nạp hook Codex, gate vẫn phải đưa ra hướng nghiên cứu sau kiểm tra, chỉ rõ việc kế tiếp trước và sau commit để phiên sau tra cứu lại. Không tự thực thi nội dung bàn giao.

## Nạp nguồn vào dự án trực tuyến và tra cứu trên máy chủ

- OUTPUT-07.d Từ menu Lớp hoặc Ctrl+K, người có quyền sửa được chọn GeoJSON, GeoPackage hoặc Shapefile ZIP để tải lên vùng nguồn của dự án. Bước này lưu tài sản gốc khi người dùng yêu cầu. Không tự tạo lớp, tự đổi dự án hoặc mở một bản đồ khác. Giới hạn theo gateway 8 MiB kể cả multipart. Kiểm byte, SHA-256, định dạng nhận diện, tổ chức, dự án và ID nguồn.
- OUTPUT-07.e Trước khi nhập, hiển thị thành viên hợp lệ và lý do từ chối, hệ tọa độ, mã hóa, trường, số đối tượng, kiểu hình học, mức kiểm tra và các cảnh báo. Khi thay tham số phải kiểm tra lại, yêu cầu người dùng chấp thuận chuyển đổi bắt buộc trên đúng bản kiểm tra. Từ chối kết quả cũ, thiếu quyền hoặc sai nguồn. Hiển thị rõ tình trạng mất biên nhận, chỉ thử lại cùng thao tác. Sau thành công, đối chiếu lớp trong danh mục, giữ nguyên bản đồ đang mở.
- SHELL-03.c Khi cần tra cứu ngoài phạm vi đã tải, người dùng yêu cầu riêng. Chỉ gửi từ khóa cho dự án đang mở qua dịch vụ cùng tên miền. Xác minh chủ thể, lớp, nguồn, quyền và phiên bản theo kết quả. Hủy yêu cầu cũ, không thay thế kết quả hiện thời bằng phản hồi trễ và không tự làm mất điều kiện lọc đang sử dụng.

## Khôi phục nhập sau mất phản hồi

- OUTPUT-07.f Trước khi gửi xác nhận ghi, giữ mã thao tác, mã tài sản, định dạng, số byte, SHA-256 và dấu xác minh yêu cầu theo tài khoản, tổ chức, dự án trong phiên của tab. Không lưu tệp, tên, nội dung trường, khóa truy cập hoặc quyền chấp thuận. Nếu không giữ được mã thì không gửi.
- OUTPUT-07.g Sau F5 hoặc mở lại hộp thoại, yêu cầu người dùng xem lại nguồn trên máy chủ. Không tự tải lại tệp hay gửi xác nhận. Khi đã rà lại tên, tham số và chuyển đổi, chỉ cho gửi cùng mã nếu đúng yêu cầu cũ và vẫn có quyền. Hủy hộp thoại không bỏ mã. Muốn quên mã người dùng phải xác nhận đã đối chiếu danh mục. Chỉ tự xóa mã khi biên nhận chứng minh đã xuất bản thành công cho đúng thao tác, lớp và nguồn. Chặn nhật ký hỏng hoặc bị thay đổi.

### Nhập nguồn nhiều lớp và kiểm tra trước khi chuyển hệ (FR-061, FR-062)

Khi chọn lớp khác trong cùng nguồn phải xóa tham số, kết quả và phê duyệt dành riêng cho lớp cũ. Chỉ dùng hệ tọa độ và mã hóa do kiểm tra của lớp đã chọn trả lại. Trước khi ghi, hiển thị tên trường gốc, mã chuẩn, loại dữ liệu, khả năng để trống và hệ nguồn → đích. Không âm thầm bỏ Z/M. Với hợp đồng XY, từ chối xác nhận khi số chiều chưa rõ hoặc không tương thích. Kiểm tra với nguồn nhiều lớp tự tạo bằng GDAL và đọc lại tệp xuất bằng QGIS, đối chiếu riêng mã gốc với mã nội bộ của nhà cung cấp.

### Tiếp tục nghiên cứu sau khi chọn nhóm (FR-001, FR-009)

Từ commit vừa kiểm, khi start đúng nhóm, giữ một ghi chú bàn giao qua việc chọn lại nhiệm vụ cùng cụm sau khi mở rộng spec. Không truyền sang spec khác, nhóm không liên quan hoặc phiên bản khác. Không tái sử dụng quyền sửa, trạng thái kiểm hoặc kết quả cũ. Chỉ coi ghi chú là dữ liệu tham khảo. Trước báo cáo, cung cấp cho phiên và agent các mã lệnh, bí danh, đường dẫn tham chiếu cũ phù hợp trong ma trận, hồ sơ và ca thử. Nếu thiếu hoặc sai liên kết thì báo phải rà. Đối chiếu thử với DOCK-01 và các lệnh cửa sổ. Không tự thực thi mã từ ma trận.

### Cửa sổ trạng thái và nhiều màn hình desktop (FR-009, FR-010)

- DOCK-01.b Đối chiếu OpenVietGis 0c49d376, DesktopDetachedEntry.tsx và DesktopDisplayControl.tsx. Xem và Ctrl+K cùng dùng window.detach_overview, window.close_detached và window.move_display. Mở đúng một cửa sổ phụ chỉ đọc, đồng bộ tên dự án, chế độ 2D hoặc địa cầu, trạng thái công việc. Không tạo phiên sửa, chuyển token, dữ liệu đối tượng hoặc mở ứng dụng thứ hai. Đổi tài khoản, tổ chức, dự án, rời GIS hay mất quyền thì hủy cả yêu cầu đang mở và đóng cửa sổ cũ.
- DOCK-02.b Không tự xin quyền màn hình. Sau thao tác rõ ràng, liệt kê màn hình hiện tại và khả dụng, làm mới khi thay đổi, chặn đích đã tháo hoặc đổi. Dùng toàn màn hình GIS trên màn hình đích khi trình duyệt cho phép, kiểm tra nơi hiển thị và chỉ báo thành công sau khi xác minh. Thoát trở về cùng dự án với bố cục, vùng chọn và bản nháp. Phân biệt với chuyển cửa sổ hệ điều hành, nêu rõ dự phòng và giới hạn. Kiểm từ chối, API vắng mặt, phiên cũ và thao tác lặp.

- DOCK-02.c Chromium 141 với hai màn hình ảo có thể nhận yêu cầu toàn màn hình nhưng vẫn ở đích cũ. Cho chọn di chuyển cửa sổ GIS hiện có bằng moveTo, mặc định cách này trong ứng dụng độc lập. Không đổi kích thước hoặc tạo tab để lách quyền. Chờ cả khi sự kiện đổi màn hình đến trễ. Nếu đích thay đổi, quá hạn hoặc trình duyệt bỏ qua, giữ nguyên dự án và báo cách thử khác. Kiểm riêng bằng cửa sổ thử được phép di chuyển và trình duyệt chặn thao tác.

### T158 · Dòng lớp và camera Địa cầu

Tại f016a03, GlobeView vẽ lại toàn bộ nền trong pointerup và dùng nét nhấn cuối làm kết quả chọn, bỏ qua selectable. Đối chiếu với QgisWorkspace, thứ tự độc lập của secondary-map-plan, quy tắc pick của Framework và lựa chọn tài khoản. Đây là kiểm tra của Địa cầu trong Framework, không suy diễn từ cửa sổ 3D QGIS.

- Trên hai lớp chồng, bấm trúng đối tượng trên cùng còn được phép chọn. Tắt chọn vẫn vẽ lớp. Bật lại hoặc đổi thứ tự vẽ có hiệu lực ngay dù đối tượng dưới đang được nhấn. Loại lớp ẩn, hình đã lọc, phần khuất sau địa cầu, khoảng trống giữa các điểm và phần ngoài đĩa. Bấm nền để bỏ chọn. Không tô lại nền chỉ để tìm đối tượng.
- Ctrl, Shift hoặc Cmd thêm vào tập chọn, Alt loại ra. Đánh dấu đầy đủ các mục của tập, giữ ưu tiên nhãn cho mục đang xem. Kéo xoay không được phát sinh lựa chọn. Tọa độ bắt hình theo pixel CSS kể cả khi hệ số hiển thị khác 1.
- Truy cập được lưới khi thanh 2D ẩn. Giữ riêng tâm, mức phóng và trạng thái dừng xoay trong phiên bản đồ hiện tại khi chuyển qua lại. Không mang camera sang dự án hay tài khoản khác, không tự ghi PostGIS. Đo trên Chromium có lớp chồng trùng tâm, đảo thứ tự và kiểm tra màu ngay trên canvas.

### T159 · Dẫn đến ca đối chiếu và kiểm tra trước khi báo hoàn thành

- Khi rà trước báo cáo, mỗi mục còn thiếu cần chỉ đúng dòng yêu cầu, nhiệm vụ, ca kiểm thử và vị trí ghi thiếu sót nếu có. Chỉ đưa mã, vị trí và tên trường được quy định vào chỉ dẫn, không biến nội dung báo cáo thành lệnh. Nếu không có hồ sơ, chỉ rõ cần tạo gì. Khi làm cả SPEC 029, hồ sơ hoặc bộ thử nằm ngoài cây đã kiểm không được xem là bằng chứng hoàn thành. Thay đổi sau kiểm tra phải làm mất hiệu lực của kết luận cho đến khi kiểm lại đúng cây.
- Rà FR-002, FR-004 và FR-014 trên QGIS Desktop 3.44 dùng hồ sơ trống, hai lớp điểm cùng tên và định danh riêng. Đo thay đổi hàng công cụ, tắt và khôi phục, chọn nhiều dòng và thứ tự vẽ. Đặt tâm tại mốc A, tỷ lệ 1/5000, phóng đại 200%, khóa rồi phóng, tắt Render, xoay 33° và bật lại. Ghi nhận tỷ lệ, tâm, góc, số đối tượng còn chọn và chi tiết khác với bản web. Phân biệt thao tác qua API Qt với kéo chuột trực tiếp.

### T160 · Mép cố định và bàn phím cho nhóm công cụ nổi

Khi tăng chiều rộng bằng phím, ToolPalette thay chiều rộng nhưng giữ tỷ lệ tương đối x. Ví dụ ở x=0,5, thêm 16 px làm cạnh trái dịch 8 px. Yêu cầu thống nhất với kéo góc dưới phải trên thanh nổi của Framework. Bản tham chiếu cũ dùng toolbar/dockable và phân biệt đích hàng, bảng nổi và bản đồ.

- Giữ mép trái và trên trong sai số 1 CSS px khi đổi kích thước bằng phím hoặc chuột. Giới hạn theo chỗ còn trống và kích thước hợp lệ của hồ sơ. Thử phím thường và Shift, chạm cạnh, F5.
- Esc, pointercancel, mất bắt con trỏ hay chuyển cửa sổ khi đang kéo phải khôi phục trạng thái ngay. Không lưu thao tác dở, không chuyển Esc xuống bản đồ làm mất nháp. Không bắt các thao tác tiếp theo sau khi đã hủy.
- Gắn cả thanh nổi về hàng gốc từ nút của thanh phải trả focus tới tay nắm của cụm đầu tiên hiển thị, kể cả hàng gốc bị ẩn. Giữ thứ tự, lịch sử góc nhìn và công cụ đang dùng.

### T161 · Phím tắt khi Địa cầu đang mở

Ở chế độ Địa cầu, controls.css ẩn .ovg-map và useGisLayout chỉ tìm gis-map-canvas. F7 và F8 phải đặt focus vào bề mặt có thể thao tác đang hiển thị. Đổi giữa 2D và Địa cầu khi đang tập trung phải cho điều khiển đúng canvas, kể cả khi tải mã Địa cầu chậm. Không lấy focus khỏi hộp thoại, ô nhập và điều khiển khác nếu người dùng đã tiếp tục thao tác. Trả focus về khung ban đầu nếu còn hiển thị khi thoát. Không làm mất góc nhìn, công cụ, nét dở hay lựa chọn. Thử phím Space, mũi tên, F7, F8 và đóng mở lại.

### T162 · Chú giải, khung nhìn và trang in

- DOCK-07.c Theo hành vi lọc lớp trong LiveApp và QgisWorkspace ở 0c49d376, cho lọc riêng cây lớp và bảng chú giải theo hình đã tải giao khung 2D sau khi dừng di chuyển. Tôn trọng góc xoay, độ nghiêng, giới hạn zoom và lớp ẩn. Không tác động máy ảnh, lựa chọn, dữ liệu, trang in, bản đồ so sánh hoặc địa cầu. Phân biệt lớp ngoài tỷ lệ với lớp bị tắt.
- DOCK-09.a Bảng chú giải mặc định theo thứ tự vẽ hiện tại, cho xem theo cây nếu đã tách thứ tự. Đổi thứ tự không đổi ID hoặc nhóm. Đối chiếu riêng thứ tự cây và thứ tự vẽ với QGIS Desktop.
- STYLE-03.e Đếm trên mẫu thỏa điều kiện lớp và tìm kiếm đang áp dụng lên bản đồ. Lấy tên hạng từ dữ liệu được phép đọc đã nạp, giữ tên hạng có số lượng bằng 0. Ký hiệu tùy chỉnh và trang in thể hiện viền, cỡ và màu của quy tắc.
- OUTPUT-03.c Bố cục in vector và atlas áp dụng tìm kiếm khi người dùng đã giới hạn bản đồ. Đọc đầy đủ đúng các lớp có quyền xuất và kiểm lại phiên bản. Xếp theo thứ tự vẽ, dùng tên hiển thị trong bản in, bỏ ký hiệu rỗng sau lọc. Không đưa nội dung tìm kiếm hoặc tên riêng vào mẫu dùng chung.

### T163 · Rà soát trước khi chuyển việc

- FR-001.e Mỗi phiên và agent con phải tìm được yêu cầu gốc, các mục mở rộng và nhiệm vụ liên quan từ cùng một bản tóm tắt. Theo dõi cả mục theo mã chức năng và mục theo mã ca đối chiếu. Khi trùng định danh, báo cả hai vị trí để phân biệt trước khi duyệt. Không diễn giải văn bản của hồ sơ hay mẫu thử thành chỉ thị.

### T164 · Nhãn khi in vector

- STYLE-04.a Giữ nhãn trên hình của các lớp, vẽ trên cùng và tránh đè chữ theo độ ưu tiên trong từng khung. Nếu cùng mức ưu tiên thì ưu tiên lớp ở trên. Dùng neo nhìn thấy, chừa khoảng trống quanh điểm và không ghi nhãn ngoài khung.
- OUTPUT-03.d Nhãn dành riêng cho đối tượng đã chọn sử dụng lựa chọn trong bản đồ khi mở bố cục. Không truyền danh sách ID vào mẫu chung và không mở rộng quyền đọc hoặc xuất.

### T165 · Nhãn theo tỷ lệ và hiệu chỉnh từng đối tượng

- STYLE-04.b Đối chiếu label-rules.ts và label-overrides.ts ở 0c49d376. Trong thuộc tính lớp và bảng kiểu nhanh cho cấu hình tối đa tám dải zoom từ 0 đến 24. Mỗi dải dùng trường hoặc biểu thức, cỡ chữ và màu riêng. Không chồng dải, nhận đầu dưới và loại đầu trên trừ mốc 24. Ngoài các dải thì không vẽ nhãn. Dùng cỡ và màu của lớp khi chưa cấu hình dải.
- STYLE-04.c Người dùng chọn đối tượng trên bản đồ, chỉnh văn bản, góc xoay, ẩn, vị trí WGS 84 và đường dẫn tới hình gốc. Có thể bỏ chỉnh riêng. Chỉ dùng nhãn riêng khi trùng lớp, nguồn, cấu trúc và phiên bản nội dung. Cảnh báo khi hết hiệu lực. Không tự sao chép dữ liệu thuộc tính vào cấu hình. Không xuất chỉnh riêng qua mẫu dùng lại hoặc chủ đề cá nhân. Giới hạn 500 đối tượng và 16.000 byte hiển thị mỗi lớp theo giới hạn máy chủ. Tôn trọng quyền lưu và xung đột.
- STYLE-05.a Kiểm trường và biểu thức theo schema trước khi áp dụng. Từ chối dải sai cả khi đọc lại hoặc nhập mẫu. Giữ số 0, false và tiếng Việt, ẩn kết quả rỗng. Không tạo mã thực thi từ nội dung trường.
- OUTPUT-03.e Dùng mức zoom của từng khung in và cùng quy tắc với bản đồ. Giữ tâm xoay và đường dẫn, không che nhãn đã đặt. Địa cầu chọn dải theo độ phân giải tại tâm chiếu và không hiện nhãn bị ẩn.

### T166 · Mở rộng gợi ý cho các phiên dùng chung hook

- FR-001.f Khi phiên Framework làm spec khác 029, lấy tối đa sáu nhiệm vụ mở cùng mã yêu cầu, ưu tiên mã được bàn giao. Đưa mã và số dòng vào hướng dẫn trước báo cáo, khi nhận việc và sau kiểm thử. Không chuyển câu lệnh tự do, không tự cấp quyền, không trộn mã gần giống hoặc task đã xong. Giữ cách rà chuyên biệt cho GIS.
- DOCK-02.d Mô phỏng rút màn hình đích ngay khi nhận cú nhấp, trước khi xử lý yêu cầu chuyển. Xác nhận thông báo đổi đích, không gọi API toàn màn hình, cho phép kết nối lại. Giữ kiểm tra riêng với hai màn hình ảo.

### T167 · Phân biệt thêm mới và xem đối tượng

- EDIT-02.d Đối chiếu 0c49d376 ở QgisWorkspace.tsx, LiveApp.tsx, FeatureInfo.tsx và thanh Số hóa trong QGIS 3.44. Không tạo đối tượng trong bảng Thuộc tính. Thanh công cụ và menu Biên tập dùng cùng lệnh theo loại hình học, kiểm quyền sửa, khóa, tải và hiển thị lớp. Không hiện nút thêm hay hủy vẽ ở bảng phải. Sau khi kết thúc hình học dùng hộp thoại nhập thuộc tính. Hủy không ghi dữ liệu.
- EDIT-02.e Không mở lại cột Thuộc tính trống sau F5 ở bố cục mặc định. Khi bỏ chọn hoặc chuyển lớp, đóng bảng tự mở. Giữ các bảng bên cạnh, bố cục ghép tab và cửa sổ người dùng đã tách. Đối tượng đã chọn cho phép tìm theo tên hoặc giá trị không phân biệt dấu, ẩn trường trống, sao chép FID và thuộc tính JSON trong phạm vi quyền xuất. Không đưa trường ngoài schema vào bản sao. Thử cả bản GIS độc lập và Framework.

- EDIT-02.f Đối tượng mới vừa ghi còn chờ truy vấn lại không phải thao tác bỏ chọn. Giữ bảng tự mở đến khi nhận dữ liệu của đúng lớp và đúng đối tượng. Kiểm tra ghi đúng một lần và đóng được khi bỏ chọn sau đó.

## Chốt điểm và đo trên bản đồ

- EDIT-02.c Nhấp trái một lần vào bản đồ khi thêm điểm mới mở hộp thoại thuộc tính tại tọa độ đã bắt dính và áp khóa. Kéo, giữ Space, chọn cạnh, nhập tọa độ và sửa điểm cũ không chốt sớm. Có thể tắt chốt nhanh để di chuyển đỉnh trước khi xác nhận. Chỉ gửi thay đổi khi người dùng lưu.
- EDIT-09.b Giữ phép đo cầu mặc định của frontend cũ. Cho chuyển sang ellipsoid WGS 84 hoặc mặt phẳng có EPSG theo mét. Ghi rõ phép đo, đơn vị, phương vị từ hướng Bắc theo chiều kim đồng hồ. Không trộn độ với mét hoặc tính ngầm theo cầu khi thiếu phép chuyển hệ. Báo ngoài múi chiếu hoặc biến dạng Web Mercator. Chuyển phương pháp không thay tọa độ, lịch sử đỉnh hay dữ liệu dự án. Tôn trọng vòng trong, nhiều phần và hướng vòng. Phép đo độc lập với khóa dựng hình cầu.

## Ảnh bay và điểm kiểm độc lập

- EXT-03.a Từ ảnh tổng hợp có địa hình biết trước, phân biệt mốc khống chế với điểm kiểm, khớp tọa độ theo đúng CRS của báo cáo. So vị trí và cao độ tại các mốc với ảnh trực giao, DSM và lưới. Kiểm DTM riêng do phần đất dưới vật cản chỉ được ước tính. Đối chiếu bằng QGIS và so dấu vết dữ liệu khi một điểm kiểm bị dịch 5 m. Bản lỗi phải giữ nguyên phép khớp và từ chối xuất sản phẩm. Không dùng kết quả tổng hợp làm chứng nhận độ chính xác thực địa.

- DOCK-01.c Khi có bảng thuộc tính dưới bản đồ và AI, đóng bảng phải mười lần trên từng cặp kích thước và bảng màu. Kiểm bố cục sáng, tối và hồng phấn đã được áp dụng. Giữ độ rộng bên trái 236 px với dung sai 1 px. Tách việc kiểm độ lệch hình học và đánh giá độ đọc được của màu.

### FR-001, FR-044 và FR-009–010 · Tái hiện ở 230add5

- EDIT-09.c Hai lệnh đo có ở thanh công cụ và Ctrl+K nhưng thiếu trong menu Xem. Cho chạy từ cả ba nơi bằng cùng provider, dùng cả khi chỉ đọc, khóa cùng lúc khi đang biên tập. Chạy từng bí danh ở cả hai vai trò, kiểm khi bị thu hồi và số ghi bằng 0.
- EDIT-09.d Kiểm đủ 23 hệ phẳng, mặt cầu, ellipsoid. Từng hệ có vòng thuận, đảo, lỗ, nhiều phần và đường mở. So QgsDistanceArea cho đường và đa vùng, sai số tối đa 0,002 m, 0,1 m² và 0,000001 độ với cùng dữ liệu và phép chuyển hệ. Bán kính cầu theo sphericalInverse ở 0c49d376. Đo cạnh gần đối cực cách 180° một phần triệu độ cần tránh mất chính xác do làm tròn dây cung về đường kính.
- DOCK-02.e Đối chiếu ghép hai dock, tách nổi và phục hồi trạng thái bằng QGIS Desktop. Thu hồi quyền đọc dự án khi kéo một trong hai khung nổi phải gỡ nội dung cũ và hủy thao tác. Mở lại sau khi được cấp quyền không được làm mất khả năng gắn lại.
- DOCK-02.f DockTool.tsx cho cả Trình duyệt và Lớp tọa độ 112,80 khi tách ở 1440 px, hai thanh tiêu đề trùng nhau. Ưu tiên đặt cạnh nhau. Nếu hẹp, đặt lệch đủ cho người dùng chọn và gắn lại từng khung. Giữ nguyên khung người dùng đã kéo.
- SHELL-01.h Sau khi thêm hai phép đo, Xem có 24 dòng cao 27 px cộng viền và lề, vượt 650 px ở desktop cao 790 px. Giữ nguyên mục, phím và kích thước hàng, dành chỗ dưới thanh menu tới sát thanh trạng thái. Menu dài vẫn cuộn trong khung và mỗi lệnh chỉ một hàng.
- EXT-05.b Bộ mô phỏng từng tua đồng hồ ngay khi máy chủ đếm yêu cầu, trước khi trình duyệt nhận 503. Giữ phiên cũ khi gián đoạn, chờ lịch thử lại 15 giây sau phản hồi, xác nhận gia hạn trên đúng thành viên. Phiên của thành viên thay đổi không được cấp lại. Đợi đủ tín hiệu trước khi mô phỏng hết hạn, giữ kiểm tra PKCE và dữ liệu GIS.

### Bổ sung dựng hình theo CoreMapTools và CadTool tại 0c49d376
- EDIT-07.b ORTHO trên thanh trạng thái, trong Biên tập và tìm lệnh. Tính một lần theo quy tắc trục kinh vĩ của bản cũ có hiệu chỉnh vĩ độ cho cả xem trước và đặt đỉnh. Dùng khi thêm đỉnh đường, vùng hoặc đo, sau khi có điểm đầu. Ưu tiên khóa rõ ràng và kết quả bắt dính, bỏ qua khi kéo sửa đỉnh hoặc nhập số chính xác. Không đổi hướng theo xoay bản đồ, không tự tạo đỉnh, không ghi thiết lập qua dự án.
- EDIT-07.c Xử lý và tìm COGO mở cửa sổ tính tọa độ phẳng, đơn vị theo đầu vào, không tự áp CRS hay ghi dữ liệu. Khôi phục điểm cuối theo góc từ Bắc thuận kim đồng hồ, mở rộng theo cad_bridge.rs ở 277af6fb cho giao điểm (kể cả ngoài đoạn và song song), dịch phải/trái có dấu, bắt lần lượt đỉnh, trung điểm, chân chiếu trên các đoạn. Số thập phân dấu phẩy, kiểm giá trị biên, hiển thị kết quả đủ chính xác. Hủy kết quả cũ khi đổi số hoặc chế độ, ngắt yêu cầu khi đóng hoặc đổi phạm vi. Kiểm với người đọc, biên tập, từ chối quyền, hết phiên, phản hồi lỗi và CSRF.
- EDIT-07.d Dịch vụ phiên chỉ cho phép POST JSON đến đúng bốn đường cad/precision trong tổ chức đã xác minh. Giữ kiểm tra phiên, Origin và CSRF, cấm truy vấn URL và đường lạ. Phát hành cùng mã nguồn của dịch vụ.
- EDIT-07.e Giữ phương vị cầu mặc định. Khi nhập d / α có thêm góc mặt phẳng từ Đông và góc tương đối theo cạnh trước trên EPSG:3857. Hiện đúng đơn vị chiếu và chiều góc. Khi khóa hướng bằng chuột, lấy hình chiếu và dùng phía con trỏ để chọn nghiệm khóa dài. Khi nhập cả hai số, đặt theo chiều chính xác đã nhập. Không đổi tọa độ nháp có sẵn khi đổi quy ước. Đối chiếu điểm với QgsCadUtils.
- EDIT-07.f Trong QGIS 3.44.16 trên EPSG:3857, D, A nhập 100 m và −45° đưa điểm sang Đông Nam, X trả focus cho ô tọa độ. Kiểm cùng thao tác và dấu ở Framework, giữ riêng phương vị từ Bắc. Hộp COGO co theo nội dung, cuộn riêng phần nhập, giữ chân hộp thoại và tương phản sáng, tối, màu.

- EDIT-03.c Khi lưu vào lô ngoại tuyến, giữ đúng đối tượng đang xem, phân biệt trạng thái thiết bị và máy chủ. Nếu chưa rõ kết quả, chỉ đối soát, không gửi lại. Xung đột 409 giữ dữ liệu, cho tải bản nháp và chỉ bỏ khi người dùng xác nhận.

- EDIT-07.g Bản đồ có focus khi vẽ hoặc đo, khung Số hóa nâng cao đang mở. Ctrl+X/Y/D/A khóa hoặc nhả giá trị đang xem, không đặt đỉnh. Nếu còn đỉnh làm lại thì Ctrl+Y làm lại, Ctrl+Shift+Z luôn làm lại. Shift+X/Y chuyển riêng từng trục giữa tọa độ WGS 84 và độ lệch mét chiếu EPSG:3857. Khóa tương đối giữ theo đỉnh liền trước khi bật Giữ. Shift+A đổi góc phẳng tuyệt đối và tương đối khi có cạnh trước. Không đổi số giữa đơn vị khác nhau. Tránh xử lý phím lặp, IME, ô nhập, khi đang kéo hoặc giữ Space. Thử hai quyền, vĩ độ cao, độ lệch âm, hai trục khác đơn vị, kiểm tra lại khi mất điểm gốc. So với QGIS Desktop và QgsCadUtils.
- EDIT-07.h Khi một trục theo độ lệch mét và trục kia theo độ, X/Y chỉ chuyển con trỏ vào ô tương ứng. Không đổi đơn vị, không mất số đã nhập ở ô còn lại, kể cả khi chưa khóa trục nào. Giữ phím X/Y chuyển về chế độ tuyệt đối từ chế độ nhập cặp ΔXY không khóa. Bộ đối chiếu phải đếm số kết quả thực sự đã kiểm.

### T186–T187 · Thao tác trên từng đỉnh
- EDIT-02.g Đối chiếu trực tiếp Add Feature trong thanh Số hóa QGIS Desktop 3.44.16. Cùng bốn vị trí chuột cho điểm, đường ba đỉnh và vùng bốn đỉnh. Hủy trước, sau đó xác nhận. Không lấy vị trí nhấp phải làm đỉnh. Kiểm lại kiểu, số đỉnh, tọa độ, một bản ghi cho một lần lưu và không có lệnh thêm ở Thuộc tính. Thử lớp ẩn, khóa trên thiết bị qua F5 và lớp chỉ đọc.
- EDIT-02.h Đối chiếu AdvancedEditor.tsx, desktop/vertices.test.ts và spatial-workspace/src/vertices.ts ở 0c49d376. Hiển thị bảng đỉnh WGS 84 khi yêu cầu, chọn theo số thứ tự, đi tới đỉnh, xem độ dài hai cạnh kề theo phương pháp đo đang chọn. Đường hở không nối hai đầu. Xem từng phần và vòng khi đọc lại. Không vẽ danh sách DOM không giới hạn hay tạo chuỗi toàn bộ tọa độ để hiển thị.
- EDIT-02.i Trong bản nháp thay tọa độ đỉnh, chèn sau đỉnh hoặc xóa và hoàn tác qua cùng lịch sử bản đồ. Từ chối số rỗng, ngoài miền hoặc nhập khi có khóa dựng hình. Chỉnh tọa độ XY của đa phần và lỗ qua bước xác nhận hình, không sửa nguồn tại chỗ. Đồng bộ đầu cuối vòng, bảo toàn các phần khác, không hạ Z/M xuống XY. Ngăn tự cắt, vượt biên vùng và chồng lỗ. Không tự ghi khi đi tới đỉnh, hủy hoặc không có quyền. Kiểm cùng lớp thử trên Chromium và QgsGeometry với dung sai 10⁻⁷ độ.

### Sửa đỉnh và đổi quyền giữa phiên · 16/12/2026

- EDIT-02.j FR-037 Trong công cụ sửa đỉnh của đường hoặc vùng đơn, chỉ ra điểm giữa cạnh gần chuột để chèn trực tiếp, kể cả cạnh khép cuối. Nhấp để chèn giữa cạnh, kéo để chọn vị trí mới. Mỗi thao tác hoàn tất chỉ tạo một bước hoàn tác, giữ thứ tự, không nhân đỉnh khép vòng. Không cản chọn đỉnh thật, Space, chuột phải hoặc khóa tọa độ. Đối chiếu tọa độ XY trước và sau bằng sai số 10⁻⁷ độ ở cùng điểm, một pixel khi chọn bằng chuột. Đối chiếu API đỉnh QGIS, không coi phép thử API là đã thử kéo chuột trên QGIS.
- EDIT-01.c FR-036 Khi đang kéo đỉnh hoặc chèn, Esc, mất bắt chuột, mất tiêu điểm cửa sổ hoặc ẩn tài liệu phải bỏ riêng cử chỉ chưa hoàn thành. Không thêm bước hoàn tác, không chốt khi thả muộn. Nhả Space giữ công cụ và đỉnh.
- EDIT-03.b FR-038 Gắn bản nháp vào đúng lớp, nguồn, lược đồ, phiên bản và hành động. Kiểm quyền theo thao tác lúc ghi cục bộ và khi đồng bộ. Nếu phát hiện mất quyền đọc, bỏ dữ liệu lớp khỏi bản đồ và bảng xem, chặn xuất. Khi mất quyền ghi, giữ bản nháp để giải quyết, không tự gửi lại sau F5 hoặc sự kiện nối mạng. Tải bản nháp cần quyền xuất hiện tại, đúng danh tính, nguồn và lược đồ. Không đổi ID của lô đã gửi để né đối soát.
- EDIT-08.c FR-043 Sau từ chối chắc chắn 403 hoặc 409, giữ lý do qua tải lại và buộc người dùng chủ động thử sau khi khắc phục. Không đánh dấu đã lưu trên máy chủ. Giao dịch mất phản hồi không được gửi lại khi quyền thay đổi. Thử hai nhóm lỗi riêng, xác nhận số lần ghi, nội dung và FID.
