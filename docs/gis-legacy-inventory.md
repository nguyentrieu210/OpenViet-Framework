# Đối chiếu GIS cũ với GIS trong Framework

Ngày rà mã 15/12/2026. **Chưa đủ căn cứ để công bố hai bản tương đương.** Phần đã có nhiều nhất là bản đồ vector, cây lớp, bảng thuộc tính và số hóa cơ bản. Các việc cần ưu tiên là giữ đúng dự án và quyền khi đi từ Framework sang GIS, bảo vệ bản nháp khi ghi đồng thời và kiểm tra đường đi từ nhập dữ liệu đến xuất lại. Phân tích raster, bố cục in, chuyển hệ tọa độ, đồng bộ ngoại tuyến và cộng tác theo đối tượng còn khoảng cách lớn.

Xem [SPEC 029](../specs/029-gis-parity/spec.md) và [sổ đối chiếu từng mã](gis-command-audit.md) cho vòng rà sau e2c838c. Các bảng lịch sử bên dưới ghi nhận theo thời điểm kiểm kê.

## Cập nhật ngày 15/12/2026 cho GIS tích hợp

- Đã kiểm tra trên môi trường riêng với PostgreSQL/PostGIS các thao tác mở, tạo dự án, quản lý cây lớp, đọc nguồn, đổi thứ tự, vẽ và lưu đối tượng, chọn vùng, tính trường, đối soát khi mất phản hồi và hoàn tác. Xem hướng dẫn tại [GIS Workbench](gis-workbench.md).
- Khung bản đồ chính có điều khiển phóng theo khung, chuyển góc nhìn, lưới, xoay và nghiêng. Bố cục dùng ba khung bên trái xếp từ trên xuống gồm Trình duyệt, Lớp dữ liệu và Số hóa nâng cao, thuộc tính bên phải, bảng bên dưới bản đồ. Dữ liệu điều hướng và góc nhìn tức thời không được ghi vào dự án cho đến khi người dùng lưu cấu hình.
- Bản đồ so sánh và bản đồ theo thời gian mở từ **Xem**. Các khung chỉ đọc có thể theo góc nhìn bản đồ chính. [Hướng dẫn thao tác](gis-workbench.md) phân biệt phạm vi hiển thị và toàn bộ lớp.
- Đối chiếu thao tác khóa tham số với [Số hóa nâng cao của QGIS](https://docs.qgis.org/3.44/en/docs/user_manual/working_with_vector/editing_geometry_attributes.html#the-advanced-digitizing-panel) và giới hạn ngưỡng bắt dính với `packages/spatial-workspace/src/digitizing.ts` tại mốc trước khi gỡ frontend. Phạm vi hiện có giới hạn ở các hình đã tải và đang hiện.
- Đối chiếu thêm [bố cục QGIS 3.44](https://docs.qgis.org/3.44/en/docs/user_manual/introduction/qgis_gui.html) và [khung bản đồ 2D, bộ điều khiển thời gian](https://docs.qgis.org/3.44/en/docs/user_manual/map_views/map_view.html) theo ảnh giao diện desktop. Bảng sau chỉ xét GIS tích hợp trong Framework. Mốc 162 bí danh phía dưới là của frontend OpenVietGIS cũ.

| Khu vực | Đã có đường thao tác | Còn thiếu hoặc chưa xác minh |
|---|---|---|
| Cửa sổ chính | Menu, hai hàng công cụ kéo được từng cụm và bật tắt riêng và ba cỡ biểu tượng, thanh trạng thái và bản đồ trong một Workbench | Cấu hình phím tắt, tìm lệnh GIS và tìm vị trí theo tọa độ từ cùng một ô |
| Khung làm việc | Trình duyệt nguồn, cây lớp và số hóa là ba khung độc lập. Số hóa tự mở theo thao tác hoặc mở tay. Kéo tiêu đề để ghép tab. Tách, gắn, đóng và mở lại qua Xem. Bảng dưới bản đồ, thuộc tính bên phải. F7 và F8 tạm ẩn khung, thanh công cụ. Lưu theo tên, đổi tên, cập nhật, nhập và xuất bố cục. | Khôi phục vị trí cửa sổ nổi qua nhiều màn hình, đồng bộ với máy chủ cho toàn bộ khung. API cũ tại `apps/api-rust/src/workbench_layout.rs` chỉ chấp nhận tập khung cố định. |
| Cây lớp | Đối chiếu `QgisWorkspace.tsx` và `layer-tree.ts` tại mốc 0c49d376. Chọn nhiều lớp, gộp nhóm, đổi tên nhánh, tách nhóm, đổi thứ tự theo lô, cô lập và khôi phục hiển thị, sao chép kiểu nhãn, chỉnh kiểu theo nhóm, menu chuột phải và bàn phím | Chế độ loại trừ trong nhóm, quản lý thứ tự vẽ riêng và đổi tên lớp nguồn |
| Điều hướng | Phóng, thu, xoay, nghiêng, góc nhìn trước và sau, tỷ lệ, đọc tọa độ theo 24 lựa chọn với DMS riêng và thước tỷ lệ | Dấu trang theo dự án, đồng bộ tâm và tỷ lệ độc lập, khóa tỷ lệ, hiển thị phạm vi nhìn của cửa sổ khác |
| Bản đồ bổ sung | Một khung so sánh vector, một khung thời gian, có đồng bộ một chiều | Nhiều bản đồ cùng loại, chủ đề hiển thị, liên kết hai chiều và kết xuất hoạt ảnh |
| Dữ liệu theo thời gian | Xem ngày UTC và khoảng tùy chọn trên một lớp vector có trường thời điểm | Nhiều lớp, raster, bộ lọc trực tiếp trên bản đồ chính và xuất khung |
| Biên tập | Vẽ và sửa hình đơn, khóa X/Y hoặc d/α, bước góc, song song và vuông góc theo cạnh chuẩn, hoàn tác và làm lại đỉnh, lịch sử, kiểm tra phiên bản | Hệ tọa độ phẳng tùy chọn, tọa độ tương đối, đường dựng, sửa hình nhiều phần và topo liên lớp |
| Bắt dính | Đỉnh và cạnh theo lớp, ngưỡng pixel hoặc mét chiếu, chọn lớp và lưu tùy chọn theo dự án trên trình duyệt | Giao điểm, trung điểm, bắt vào hình đang vẽ và kiểm tra toàn lớp trên máy chủ |
| Nguồn, xử lý và xuất bản | Dự án PostgreSQL/PostGIS, cây nguồn theo quyền, công cụ xử lý toàn lớp do dịch vụ cung cấp | Đối chiếu từng nhà cung cấp dữ liệu, thuật toán, mô hình xử lý, raster, mesh, địa hình, in và atlas theo danh sách bên dưới |
| Mở rộng | Có đăng ký khung trong Framework | Kiểm chứng quyền, cài và gỡ plugin GIS theo dự án. Chưa có cơ chế chạy plugin desktop QGIS trong trình duyệt |

## Mốc đối chiếu

| Mốc OpenVietGis | Bằng chứng |
|---|---|
| Nhánh `feat/frontend-rebuild-20261206` | `bcc12856d5f0d0d9e74d4c231c0e814c2e0c82b3`, cây `apps/frontend/src` là `8628b20420fb6d1985e0b9ce85554a9c4b9ea45a`. Có 608 tệp, 161 bí danh lệnh. |
| [Bản cuối trước khi gỡ](https://github.com/nguyentrieu210/OpenVietGis/tree/0c49d37605ae85cf94e8fbc891e78a1c77313043/apps/frontend/src) | `0c49d37605ae85cf94e8fbc891e78a1c77313043`, cây `a8ab79edb3a27e5d6c5854e18a8deb1b111409da`. Đây là mốc dùng trong báo cáo. So với rebuild, 10 tệp được thêm và 12 tệp được sửa. Phải giữ cả CADREF, đối chiếu CAD–GIS, nền raster, đường dẫn chi phí khảo sát ERP và thao tác logo mở dự án. |
| [Commit gỡ ứng dụng](https://github.com/nguyentrieu210/OpenVietGis/commit/f4b07bde05d4dd5f5f2a9ec05a120fca1f20c218) | Ngày 12/12/2026. Lịch sử theo đường dẫn trên main xác định commit cha trực tiếp ở hàng trên. Khi rà, HEAD mặc định trỏ `main` tại `277af6fb062c72a25c0ddd7d5a3c72eefc68d053`, không còn `apps/frontend/src`. |
| Framework | Cơ sở `86fd0426f2166441b6134886da9c41af237bdf2a` cùng thay đổi trong thư mục làm việc ngày rà. Đã đọc cả tệp đang tích hợp. Mức độ trong bảng là bằng chứng mã nguồn, chưa xác nhận bản triển khai hoặc nghiệm thu thao tác. |

## Cách tái tạo

Từ thư mục gốc Framework, dùng thư mục Git OpenVietGis độc lập có hai mốc trên. Với bản sao một phần chỉ cần cây thư mục và các tệp khai báo. Đọc bằng Git, không khởi động mã ứng dụng cũ.

```sh
git -C ../legacy-gis ls-remote --symref origin HEAD refs/heads/main
git -C ../legacy-gis ls-tree -r --name-only rebuild:apps/frontend/src
git -C ../legacy-gis diff --no-renames --name-status rebuild 0c49d37605ae85cf94e8fbc891e78a1c77313043 -- apps/frontend/src
node scripts/gis-legacy-inventory.mjs ../legacy-gis
node scripts/gis-legacy-inventory.mjs ../legacy-gis rebuild
```

Nếu thiếu mốc cũ, dùng `git -C ../legacy-gis fetch --no-write-fetch-head --no-tags --depth=1 --filter=blob:none origin 0c49d37605ae85cf94e8fbc891e78a1c77313043`. Kiểm tra lại [lịch sử theo đường dẫn](https://api.github.com/repos/nguyentrieu210/OpenVietGis/commits?sha=main&path=apps/frontend/src&per_page=5) khi chuyển mốc.

Script in JSON gồm đường dẫn đầy đủ, số tệp theo thư mục, điểm đăng ký mô-đun, lệnh theo từng tệp, ánh xạ và danh mục nền tảng. Kết quả tái tạo ở mốc cuối gồm các tập chồng lấn sau.

- **618 tệp**, trong đó 156 tên chứa `.test.` hoặc `.spec.`. Có 193 tệp ngay gốc. Tệp hình, kiểu dáng, kiểm thử và trình điều khiển không được tính là tính năng riêng.
- **65 ID** trong `packages/spatial-workspace/commands.json`. 54 ID có cờ web. 11 ID còn lại là `project.save`, `project.restore`, `project.restore_gpkg`, `project.backup`, `survey.gps`, `view.photo`, `workspace.photo`, `window.move_display`, `window.detach_overview`, `window.close_detached`, `help.diagnostics`. Cờ nền tảng cho biết phạm vi khai báo, chưa chứng minh lệnh chạy được.
- **162 bí danh** lấy từ `LiveApp.tsx` (41), `CoreMapTools.tsx` (60), `editing/AdvancedEditor.tsx` (7), `ProfessionalTools.tsx` (31, gồm hai bảng sinh lệnh), `workbenches/features/platform/processing-request.ts` (23). `workbench-command-aliases.ts` ánh xạ 32 bí danh sang ID chung. `desktop/DesktopEntry.tsx` có 27 lời gọi khai báo lệnh trực tiếp. Không cộng các tập này để tính số tính năng.
- `official-module-registry.ts` tìm `modules/*/frontend/studio.tsx`. Có một điểm đăng ký nguồn `house_numbering`. Cần kiểm tra manifest, phiên bản, quyền kích hoạt và trạng thái máy chủ. `LiveApp.tsx` còn lấy lệnh mở rộng động qua `pluginUICommands` và `partnerCommands`. Danh sách tĩnh không bao gồm lệnh thay đổi theo đối tác, quyền tài khoản, dữ liệu và phiên làm việc.

## Ba bề mặt phải kiểm thử riêng

1. **GIS tệp trong Framework** đi qua `apps/web/src/App.tsx` và `packages/workbench/src/ServiceWorkspace.tsx`. Cần meta `openviet-spatial=local`, phiên Framework và danh sách dịch vụ đã xác nhận. `SpatialTools.tsx` mở `apps/web/src/gis/HostedGis.tsx`. Tệp và lịch sử thuộc phiên. Nếu tổ chức đã có bản ghi dịch vụ GIS, kể cả đang dừng, bản ghi đó giữ quyền sở hữu ID. Không tự chuyển sang công cụ tệp khi dịch vụ lỗi.
2. **GIS theo dự án** có cấu hình dựng `mode=gis`, `packages/workbench/src/gis/GisWorkbench.tsx`, `Panels.tsx`, `ProjectTools.tsx`, `projectModel.ts`, `api.ts`. Phiên GIS riêng, API cùng origin `/api/v1`. Có thể chạy độc lập hoặc được Framework mở qua `/__ovf/workspace` khi có dịch vụ phù hợp. Dùng chung `GisMap` không tự đưa thao tác tệp vào lớp máy chủ. Xem [GIS Workbench](gis-workbench.md).
3. **GIS Server xuất bản ảnh** là dịch vụ tùy chọn `openviet_gis_server`. `CloudPanel.tsx` và `deploy/service-apps/gis-server.html` chuyển bản sao sau xác nhận. Máy chủ đích xác thực và kiểm tra quyền dự án riêng. Xem [Cloud và GIS Server](cloud-gis-server.md). Không dùng trạng thái của dịch vụ này để kết luận GIS dự án đã chạy.

## Tuyến cũ và điều kiện khôi phục

Đọc `entry-route.ts`, `workspace-route.ts`, `route-compat.ts`, `public-site/public-paths.ts`, `adaptive-workbench.ts` và `workbench-registry.ts` ở mốc cuối. Tiền tố tương thích `/devui` được bỏ ở một số bộ phân tuyến. Đường dẫn cũ cho biết ý định người dùng. Chỉ thêm ánh xạ khi có đích rõ và kiểm tra đúng quyền.

| Nhóm | Tuyến cũ | Đích hiện tại và phần cần xác nhận |
|---|---|---|
| Vào ứng dụng | `/workbench`, `/app`, `/app/{home,projects,organizations,settings,account,admin}`, `/identity` | Dùng trang chủ, tài khoản, tổ chức và quản trị chung của Framework. Kiểm tra quyền khi quay lại dự án. |
| Dự án | `/app/organizations/{org}`, `/app/organizations/{org}/projects`, `/app/organizations/{org}/projects/{project}` | `GisWorkbench` nhận `/`, `/app` và tuyến dự án kết thúc bằng `/map`. Kiểm tra mã sai, phiên hết hạn và tổ chức khác. |
| Phân hệ con | Sau mã dự án có `spatial`, `map`, `catalog`, `transfers`, `editing`, `queries`, `processing`, `cartography`, `platform-hub`, `cad`, `external`, `collab` | Bộ tương thích cũ cũng nhận dạng dạng rút gọn `/organizations/…`. Chưa thấy bộ ánh xạ đầy đủ sang các bảng mới. Tránh tự mở một dự án thay thế. |
| Kết nối | `/app?qgis_connect=1`, `?auth_complete=1`, `?marketplace=1`, `?developer=1`, lời mời, `/mobile/{authorize,callback}`, `/desktop/{authorize,callback}` | Cần kiểm tra riêng callback, chống phát lại, xác thực nhà cung cấp, lời mời, khôi phục tài khoản, ủy quyền và QGIS connector. Chỉ kiểm kê phần di động, chưa đưa vào phạm vi giao diện desktop. |
| Offline và công khai | `/offline-field/{org}/{project}`, `/features`, `/download`, `/download/archive`, `/docs`, `/plugins`, `/community`, `/changelog` | Cổng giới thiệu và kho ứng dụng đã có bề mặt chung. Chưa chứng minh đồng bộ phiếu thực địa ngoại tuyến hoặc chuyển hướng từng liên kết cũ. |
| ERP | `IntegrationCatalog.tsx` gọi `erpSurveyLink` với `ovg_org` và `ovg_project` | Phải khớp danh mục được phép và origin HTTPS. Thử cả hai chiều ERP–GIS, quyền chỉ đọc, dự án sai và công ty khác. |

## Đối chiếu toàn bộ 162 bí danh lệnh GIS web

**Có** là đã tìm thấy đường thao tác trong mã. **Một phần** là khác phạm vi, khác dữ liệu hoặc chưa đủ điều kiện dùng. **Thiếu** là chưa tìm thấy tại giao diện tương ứng. Các trạng thái áp dụng cho kết quả nghiệp vụ của nhóm, không bảo đảm gõ bí danh cũ sẽ chạy lệnh. Tên tệp mới dưới đây thuộc `apps/web/src/gis` hoặc `packages/workbench/src/gis`.

| Bí danh | Mức hiện tại | Bằng chứng và phần cần làm |
|---|---|---|
| OPEN SAVE VIEW HISTORY RELOAD WORKSPACE | Một phần | Chọn dự án máy chủ, mở tệp, đổi bố cục. `GisSpace.tsx` lưu Dockview, `localProject.ts` hỗ trợ dự án .ovgis. `useMapDocument.ts` lưu cấu hình và góc nhìn, kiểm tra biên nhận và khôi phục phiên bản. Cần kiểm tra tải lại nguồn và phục hồi nháp ngoại tuyến. |
| LA ADD LAYER LAYERS NEWLAYER HIDE SHOW UP DOWN | Có cơ bản | `LayerDock`, `HostedGis`, `ProjectTools`. Tổ chức lớp, nhóm, đổi thứ tự và tạo lớp. Cần kiểm tra quyền theo nguồn, khóa, tỷ lệ hiển thị và lưu cấu hình. |
| ZE ZL ZS ZI ZO ZOOM PAN MAPPAN MAPSELECT CLR | Có cơ bản | `GisToolbar`, `GisMap`, `MapReadout`. Thử tâm thu phóng, vừa lớp, vừa đối tượng, góc xoay, hướng bắc, bàn phím và khôi phục góc nhìn. |
| DIST AREA END ESC SNAP OSNAP | Có cơ bản | `mapMeasure.ts` đo gần đúng trên mặt cầu. `mapSnap.ts` tìm đỉnh trước cạnh trong Web Mercator. Kiểm tra phạm vi lớp được phép bắt dính và độ sai khác với số đo hệ phẳng. |
| IDENTIFYALL SELRECT SELPOLY DESELECT | Một phần | Chế độ tệp có nhận diện nhiều lớp tại một điểm, quét khung và đa giác trên lớp hiện tại. Shift thêm, Alt loại. Bảng thuộc tính đánh dấu theo cặp mã lớp và đối tượng. Cần kiểm tra tương đương trên nguồn máy chủ và lệnh bàn phím. |
| BASE WMS TILES | Một phần | `Overview`, `GoogleTiles` cho nền có lựa chọn. Tách quyền nguồn ngoài, kiểm tra vùng nhìn bị gửi đi. Chưa có đủ WMS, WMTS, vector tiles theo lớp và chính sách bộ nhớ đệm. |
| MAPVIEW TEMPORAL | Một phần | ReviewPanels và timeSeries cho phép xem vector độc lập, sắp xếp, ẩn lớp, theo góc nhìn, xem từng ngày UTC hoặc khoảng thời gian. Còn thiếu chuỗi raster và nhiều cửa sổ cùng loại. |
| STYLE LABEL | Một phần | `LayerStyle` có màu, kích thước, độ mờ, nhãn trường. Thiếu quy tắc ký hiệu, phân lớp theo giá trị, biểu đồ, nhãn theo biểu thức, xung đột và nhập/xuất kiểu từ `symbology/`. |
| ATTR ATTR_EDIT ATTR_FORM SCHEMA QUERY | Một phần | `AttributeTable`, `Panels`. Tìm, lọc, sửa ô, thêm trường cục bộ và ghi theo metadata máy chủ. Cần mẫu nhập, quan hệ, ràng buộc, truy vấn không gian và phân trang toàn nguồn. |
| BULK CALC JOIN STATS | Một phần | Nút ƒx trong bảng tệp có gán hàng loạt, sao chép trường, tính số, thống kê nhóm và xuất CSV. Dự án PostGIS dùng FieldCalculator với chọn theo lớp, tính thử và ghi giao dịch qua API field-calculation. Còn thiếu ghép bảng theo khóa và thống kê nhóm trên toàn nguồn trực tuyến. |
| EDIT POINT LINE POLYGON MOVE VERTEX UNDO REDO ERASE EDITHISTORY | Một phần | `localEdits` và `GisMap` hỗ trợ hình đơn 2D, chỉnh đỉnh và hoàn tác cục bộ. `api.ts` có thao tác tạo, lưu, dời, xóa theo quyền. `EditHistory.tsx` hiển thị trước và sau, đảo lần mới nhất trên PostGIS và đối chiếu mã thao tác khi mất phản hồi. Chưa có hoàn tác nhiều bước liên tiếp và chỉnh sửa theo nhánh. |
| DELSEL SPLIT MERGE TOPOLOGY TOPOCHECK | Một phần | Có xóa tập chọn cùng lớp tệp với xác nhận và hoàn tác. Quality kiểm tra thiếu hình, trùng ID, tọa độ, đỉnh và tự cắt. Cần tách, ghép và sửa topo có xác nhận. |
| IMPORT EXPORT | Một phần | Đọc và ghi GeoJSON, xuất riêng tập chọn một lớp, CSV bảng thuộc tính. importVector hỗ trợ CSV tọa độ, KML, GPX và ZIP Shapefile WGS 84. Còn thiếu hàng đợi, kiểm chứng, xuất theo vùng nhìn, WKT và định dạng nhị phân. |
| TOOLBOX BUFFER CLIP DISSOLVE INTERSECTION UNION CENTROID CENTROIDS | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. `Processing.tsx`, `vectorOps.worker.ts`, `vectorOps.ts` có 5 phép cục bộ. Hợp nhất toàn lớp gần với dissolve toàn bộ, chưa phải phép phủ Union chia vùng và giữ thuộc tính cả hai lớp. Cắt và giao chỉ nhận vùng. Tâm theo độ dài hoặc diện tích trên mặt phẳng kinh vĩ độ. |
| DIFFERENCE SYMDIFF FEATURE_DIFFERENCE FEATURE_INTERSECTION FEATURE_UNION MERGELAYERS SPLITLAYER | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. Cần tách lệnh tác động lên đối tượng đã chọn khỏi lệnh chạy trên cả lớp. Kiểm tra lỗ, hình rời, thuộc tính trùng tên, kết quả rỗng. |
| HULL CONVEXHULL SIMPLIFY SIMPLIFYLAYER SMOOTH DENSIFY LINEINTERSECT POINTSALONG LOCATEALONG | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. Biến đổi hình học và tham chiếu tuyến. Kiểm tra dung sai theo CRS và tính hợp lệ sau khi xử lý. |
| SPJOIN SPATIALJOIN COUNTPOINTS NEAREST NEARESTJOIN DISTMATRIX DBSCAN KMEANS VORONOI DELAUNAY HOTSPOT HEATMAP IDW KRIGING | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. Phân tích không gian, nội suy và phân cụm. Cần nguồn mẫu, tham số, thứ tự, hệ đơn vị, quy tắc xử lý giá trị thiếu và so sánh kết quả. |
| MODELER JOBS | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. `processing/ProcessingModeler`, `model-run-journal`, `processing-batch`. Đã có lịch sử, hủy, chạy lại và ghim phiên bản nguồn. Còn thiếu thiết kế mô hình và chạy theo lô. |
| CRS REPROJECT GEOREF SURVEY COGO | Một phần | Có trong hộp công cụ dự án ở mức toàn lớp theo danh sách máy chủ. Có hiển thị WGS 84 và phép chiếu để vẽ. Đã thử chuyển sang EPSG:3857. Cần xác minh VN-2000, GCP, bình sai, sai số và trắc địa. Xem `Vn2000Projection`, `SurveyWorkbench`, `georeference/`. |
| CADREF DXF ORTHO MOVESET COPY OFFSET ROTATE SCALE STRETCH EXTEND TRIM FILLET | Thiếu trong GIS | Cần kiểm chứng CAD tham chiếu GIS và ngược lại, nền raster, lịch sử công cụ, hệ tọa độ và quyền. Xoay khung nhìn khác phép xoay đối tượng. Việc mở CAD riêng chưa chứng minh tích hợp. |
| RASTER RGB RASTERCALC RASTERCLIP MOSAIC RESAMPLE RASTERWARP RECLASS POLYGONIZE RASTERIZE ZONAL | Thiếu | `raster/`, `ProjectRaster`. Cần nguồn ảnh, băng, NoData, thống kê, chuyển đổi, xuất và quyền. GIS Server xuất bản GeoTIFF chỉ bao phủ một phần luồng lấy dữ liệu. |
| NDVI NDWI NDBI CHANGE SENTINEL | Thiếu | `SentinelWorkbench`, kế hoạch thời gian trong `raster/`. Kiểm tra chọn cảnh, mây, thời điểm và chỉ số trên dữ liệu tham chiếu. |
| TERRAIN HILLSHADE SLOPE ASPECT CURVATURE VIEWSHED FLOWDIR FLOWACC WATERSHED CUTFILL DEMPOINTS PROFILE STREAMS CONTOUR | Thiếu | `TerrainEngineering`, `SurveyTerrain`, `terrain/`. Phụ thuộc DEM, hệ cao độ, đơn vị, xử lý cửa sổ lớn và kiểm tra đường thoát nước. |
| LAYOUT PLOT PRINTCLASSIC | Thiếu | `cartography/` có bố cục, atlas, chú giải và lịch sử. Cần so sánh bản in PDF theo tỷ lệ và khổ giấy. |
| FIELD REVIEW PLUGIN OPS | Một phần ở cấp nền tảng | Framework có tài khoản, ứng dụng và quyền. Cần khôi phục quy trình khảo sát, duyệt thay đổi, plugin theo dự án và giám sát vận hành GIS. |

## Luồng cần kiểm tra ngoài danh sách bí danh

| Thành phần cũ | Mã hiện có và phạm vi còn thiếu | Điều kiện thực hiện |
|---|---|---|
| `LiveApp`, `QgisWorkspace`, `ProjectWorkbenchFrame`, `StudioDockview`, `AdaptiveRail`, `compat/` | `GisSpace` có bản đồ, lớp, thông tin, chi tiết, bảng, Cloud, công cụ và chất lượng. Kiểm tra chuyển công cụ, đóng, mở lại, điều hướng bằng bàn phím và bố cục. | Khóa bố cục và tệp đang mở theo người dùng, tổ chức, dự án. Cần phân biệt dự án trên máy chủ với bản sao tệp. |
| `CatalogManager`, `AccessRules`, `InviteFlow`, `Account*`, `GoogleLink`, `RecoveryPage`, `WorkspacePicker` | OpenViệt ID của Framework và phiên GIS có vòng đời riêng. Cần rà quyền thành viên, mời, khôi phục, quản trị nguồn và tổ chức. | Xác thực và quyền dự án thực ở API. Không tự bật liên kết nhà cung cấp danh tính. |
| `collaboration/`, `features/collaboration/`, `QgisConnectPage`, `QgisBindingManager`, `IntegrationCatalog` | Chưa thấy trọn luồng bàn giao QGIS, xử lý xung đột, khóa đối tượng, hiện diện, ghim tác vụ, chat vị trí và duyệt. Chat nhóm Framework chỉ giải quyết một phần. | Dịch vụ liên kết, phân quyền theo nguồn và đối tượng, thời hạn khóa, sự kiện thời gian thực và thu hồi. |
| `SpatialCache`, `SpatialIncremental`, `SpatialSyncCore`, `platform/`, `offline-entry`, `workbenches/features/offline/` | `CloudProjects` lưu bản sao .ovgis qua `/api/cloud/drive`, kiểm tra hạn mức và tên. Cần xử lý tiếp nhật ký ghi, đồng bộ gia tăng, ngoại tuyến và phục hồi sau mất kết nối. | Không suy ra đã có đồng bộ từ khả năng lưu tệp. Thử mất mạng, thay quyền trong lúc đồng bộ, đọc lại giao dịch chưa rõ kết quả, chuyển tài khoản. |
| `navigation/`, `SavedScenePanel`, `MapInspectPanel`, `FeatureInfo` | Có tra cứu, định vị và xem chi tiết. Chưa đủ chỉ đường, mạng lưới, đánh dấu, lưu cảnh và nhận diện nhiều lớp. | Cần dữ liệu mạng, quyền dịch vụ tìm kiếm, chính sách gửi vị trí và thứ tự kết quả ổn định. |
| `point-cloud/`, `Spatial3DSettings`, `TilesetPanel`, `DsmPanes`, `local-mesh`, `desktop/PointGroundPanel` | `GlobeView` là địa cầu trực giao từ d3-geo. Chưa có bằng chứng về LAS, LAZ, COPC, EPT, mesh, DSM, chia mức chi tiết hoặc thao tác đám mây điểm bên trong GIS mới. | Tách kiểm thử tệp, luồng đọc theo phạm vi, GPU, ngân sách bộ nhớ và cảnh 3D. |
| `desktop/Photo*`, `desktop/photo/`, `desktop/RemoteTiffPanel`, `georeference/` | `HostedFlycam` đọc EXIF JPEG, xuất và bàn giao điểm GPS qua GeoJSON. Chưa có chuỗi xử lý ảnh gốc, GCP, ghép ảnh, dựng mô hình và báo cáo độ chính xác. | Cần năng lực xử lý ảnh hoặc host native, dữ liệu bay, hệ cao độ và đối chiếu độc lập. |
| `OgcPublishing`, `features/collaboration/connectors/DataSources`, `transfer/CloudUploadPanel`, `raster/` | Luồng Cloud chuyển GeoTIFF đến GIS Server theo quyền đích. Chưa xác nhận công bố OGC, liên kết nguồn ngoài, NetCDF và báo cáo raster trong GIS dự án. | Thử quyền nguồn, quyền dự án đích, giới hạn tải và thu hồi riêng. Khả năng multipart phụ thuộc dịch vụ. |
| `plugins/`, `AppMarket`, `official-module-registry`, `HouseQrLink` | `Toolbox` bật tắt bộ công cụ được đóng gói sẵn theo người dùng. Chưa chứng minh vòng đời plugin GIS, nhà phát hành, giấy phép, ETL, lịch chạy, kiểm toán và đánh số nhà. | Manifest, chữ ký, tương thích API, cho phép theo tổ chức, quyền nguồn, kiểm thử gỡ và thu hồi. |
| `ai-copilot/`, `AiCopilotPanel` | `packages/workbench/src/gis/assistant.ts` có list_layers, read_selection, find_features và focus_feature trên dữ liệu đã tải. Chưa có bằng chứng ghi tự động, thao tác CAD, xuất bố cục và điều phối cũ. | Thử giới hạn dữ liệu trả về, quyền đọc, thay đổi lựa chọn, phiên hết hạn và cấm ghi trái quyền. |
| `desktop/`, `cad/`, `geometry/` | Hoạt động đa cửa sổ, bridge native, WASM, tác vụ nặng, tệp cục bộ lớn và luồng Desktop chuyên dụng cần danh sách kiểm riêng. | Đánh dấu cần host native nếu trình duyệt không cung cấp năng lực tương đương. Không gán trạng thái đạt từ tên tệp hoặc ảnh chụp. |

## Các bước nghiệm thu

1. **Chốt phạm vi.** Lưu SHA hai kho, danh sách 162 bí danh, danh mục 65 ID và đăng ký động theo vai trò. Mỗi trường hợp cần mục tiêu, đầu vào, quyền, đường mở, kết quả kỳ vọng, bằng chứng chạy và trạng thái. Khi thêm plugin, ghi thêm lệnh được đăng ký thực tế vào phiên thử.
2. **Kiểm tra tách phiên.** Tạo dữ liệu giả cho hai tổ chức và hai dự án. Thử quyền đọc, sửa, bị thu hồi, dịch vụ dừng, hết hạn và nguồn lỗi. Không chuyển ngầm sang GIS tệp. Đóng mở Dockview, F5, đăng xuất, kiểm tra dự án, lớp nháp, bảng và quyền sau mỗi bước.
3. **Kiểm tra công cụ tệp.** Chạy `node --test packages/workbench/tests/gis-*.test.mjs apps/web/tests/gis-vector.test.mjs scripts/flycam.test.mjs`. Thử dữ liệu rỗng, tệp hỏng, tọa độ sai CRS, 3D, lỗ, vùng rời, hai lớp trùng mã và giới hạn tải. Đối chiếu các phép đo, diện tích, thuộc tính và hình học sau xuất rồi mở lại với dữ liệu chuẩn. Kiểm tra xoay, bắt dính, đo, hủy, làm lại, giữ đúng vị trí con trỏ và không treo giao diện.
4. **Kiểm tra tích hợp trên máy phát triển.** Chạy typecheck, dựng cả Framework và cấu hình GIS, dùng `e2e/spatial-tools.local.mjs` cho bộ tệp và `e2e/gis-workbench.mjs` cho giao diện dự án. Phân biệt phản hồi mô phỏng với API thật. Với máy chủ thử độc lập, xác nhận dữ liệu bằng lần đọc mới, xung đột chỉnh sửa hai phiên, idempotency, phân trang, quyền cấp đối tượng và cập nhật khi mất mạng.
5. **Xác nhận theo nhóm chuyên môn.** So sánh tệp chuẩn, ảnh xuất, CRS và sai số với kết quả kiểm chứng độc lập. Ghi rõ công cụ nào cần API, host native, nhà cung cấp nền, quyền hoặc dữ liệu chưa có. Chỉ coi tương đương khi cùng tác vụ đạt trên đúng bề mặt và có bằng chứng của bản dựng được phát hành.

Báo cáo này đã kiểm kê tĩnh cả hai cây và đối chiếu mã nguồn trong thư mục phát triển. Các bước nghiệm thu ở trên là danh sách cần thực hiện, không xác nhận vận hành trên production.

## Kiểm tra bổ sung trên dự án PostGIS tích hợp

Đã đối chiếu `Basemaps.ts`, `CoreMapTools.tsx`, `LayerProperties.tsx`, `QgisWorkspace.tsx` của mốc trước khi xóa. Kiểu chuẩn của API 277af6f cho phép màu, độ đậm, nét, bán kính, đường dẫn nhóm và đối tượng JSON hiển thị. Bản mới dùng `display.labelField` và `labelHidden`, giữ nguyên khóa hiển thị khác khi lưu. Chưa diễn giải đầy đủ biểu thức và quy tắc phân loại cũ.

Đã kiểm tra bằng Chromium với API Rust và PostGIS riêng, danh tính mô phỏng. Sau khi đổi thứ tự hai lớp, nhãn, nhóm lồng, độ đậm và bán kính, tải lại dự án vẫn đọc đúng trạng thái. Chuyển địa cầu về 2D khi bắt đầu vẽ đã đạt. Google Hybrid và Satellite đã kiểm thử bằng ô ảnh mô phỏng, gồm lỗi tải. Chưa kiểm tra nguồn thực tế, EOX và Sentinel theo tháng. Xem thêm kiểm thử hồi quy dùng dữ liệu mô phỏng trong `e2e/spatial-tools.local.mjs`.

Đã thử trên dự án PostGIS riêng với phiên Framework mô phỏng. Chromium tạo điểm, sửa thuộc tính, xem lịch sử, hủy xác nhận và đối chiếu lần hoàn tác sau khi chặn phản hồi thành công. Kiểm tra làm lại, hoàn tác tiếp, xung đột 409 và gửi lại cùng mã đều đạt. Trường hợp chỉ đọc đã kiểm tra trong `e2e/gis-workbench.mjs` bằng API mô phỏng.

### Góc nhìn, quản lý lớp và tính trường

Đối chiếu `QgisWorkspace.tsx` (QgisLayerDock) và `attributes/ServerFieldCalculator.tsx` tại 0c49d376. Trình duyệt và Lớp dữ liệu có khung riêng. Chú giải mở từ menu Xem. Cây lớp hỗ trợ chọn nhiều lớp bằng Ctrl và Shift, lọc trạng thái và mở menu từng lớp hoặc nhóm. Chưa có đủ trình kết nối ngoài, chủ đề cá nhân và chú giải theo quy tắc. Góc nghiêng MapLibre 0–60° dùng chung với phép đổi tọa độ của công cụ. Thiếu địa hình cao độ.

Thử riêng trên i7 với PostGIS và phiên Framework mô phỏng. Đã gộp hai lớp vào nhóm lồng, đổi tên, giải tán nhóm cha, kéo lớp vào nhóm còn lại, lưu và đọc lại đúng nhóm, nhãn. Đã tạo lớp từ khung trống, duyệt nguồn, xem ký hiệu, thu mở nhóm, xoay và nghiêng bằng chuột phải, kéo điểm nhìn rồi chọn lại đối tượng, lưu góc và tải lại. Tính diện tích trên hai vùng, chọn một trong hai để ghi, từ chối phiên bản cũ, lỗi chia cho 0, tính cả lớp, đối chiếu mất phản hồi và hoàn tác đều đạt.
