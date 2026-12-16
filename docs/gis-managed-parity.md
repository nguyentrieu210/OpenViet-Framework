# Đưa dự án GIS trên máy chủ vào Workbench

Đối chiếu mã ngày 15/12/2026 tại Framework `86fd042` và OpenVietGIS `rebuild` ở `bcc1285`. Báo cáo phân biệt khả năng tìm thấy trong mã với khả năng đã chạy được trên một hệ thống thật. Đối chiếu bổ sung ở mốc cuối trước khi gỡ giao diện `0c49d376` trong [kiểm kê lệnh](gis-legacy-inventory.md).

## Lưu dữ liệu

- Trên bản web cũ, cấu hình bản đồ ghi khi người dùng xác nhận qua PUT `P/map`. SDK có thể xem lại kết quả bằng GET `P/map/operations/{operation_id}` và xem lịch sử bằng GET `P/map/history`. Thay đổi đối tượng được ghi riêng theo nguồn qua `changesets`. Xem `packages/client-sdk/src/maps.ts` và `apps/frontend/src/platform/edit-transaction.ts`.
- Chế độ khảo sát ngoại tuyến cũ dùng IndexedDB `ovg-offline-v1` để giữ gói, nháp và lô chờ xác nhận. Mã `apps/frontend/src/workbenches/features/offline/offline-store.ts` kiểm tra biên nhận đồng bộ và xung đột. Kho cục bộ desktop có cơ chế riêng dùng SQLite.
- Trong Framework, nhấn Ctrl+S ở bản đồ tệp để mở Dự án Cloud. Đặt tên và chọn **Lưu bản mới** để gửi ảnh chụp dữ liệu vào **Tệp của tôi**. Nếu tên trùng, ứng dụng thêm số vào tên tệp. Mở tệp sẽ thay thế các lớp hiện tại sau khi xác nhận. Chọn **Xuất dự án** để tải bản sao xuống máy.
- Tệp `.ovgis` phiên bản 1 chứa dữ liệu vector, thứ tự, nhóm, tên, kiểu lớp, lưới và góc nhìn 2D. Lịch sử hoàn tác, ảnh nền Google, thông tin xác thực và quyền máy chủ không được đóng gói. Giới hạn 20 lớp, 8 MiB mỗi lớp và 32 MiB mỗi dự án. Hạn mức thực tế còn phụ thuộc kho Cloud. Không có tự động ghi từng đối tượng lên máy chủ trong chế độ tệp.
- `e2e/spatial-tools.local.mjs` dùng kho giả lập trên loopback để kiểm tra biên nhận, mở lại, sửa góc nhìn sau khi lưu và từ chối dự án sai phiên bản mà không thay thế dữ liệu. Cần kiểm tra trên kho thật trong môi trường thử riêng trước khi xác nhận đồng bộ nhiều thiết bị.

## Quyết định kiến trúc đề xuất

Giữ một điểm vào **GIS** trên thanh ứng dụng. Tái sử dụng bản web GIS của Framework ở origin GIS riêng, trong vùng làm việc của Framework. Đưa các thành phần bản đồ, cây lớp, trình xem và bảng dùng chung vào bản web đó theo từng bước. Máy chủ OpenVietGIS giữ quyền truy cập dự án và dữ liệu PostGIS. Cần hoàn thành đối chiếu danh tính và phạm vi tổ chức trước khi cho phép mở dữ liệu quản lý từ phiên Framework.

| Trường hợp | Hành vi hiện có cần giữ |
| --- | --- |
| Danh sách dịch vụ đã xác minh, không có bản cài GIS, host cho phép công cụ tệp | `SpatialTools` nạp `HostedGis` cho tệp cục bộ trong phiên. Tệp Flycam được chuyển theo thao tác của người dùng. |
| Có bản cài `openviet_gis`, đã bật, trạng thái `ready`, origin hợp lệ, host cho phép giao diện dịch vụ | `ServiceWorkspace` mở `/__ovf/workspace` tại origin dịch vụ. Gói web dùng `GisWorkbench` với API cùng origin GIS. |
| Bản cài đang khởi tạo, dừng hoặc lỗi | Bản cài vẫn giữ mã ứng dụng GIS. Không mở một công cụ tệp khác dưới cùng mã để lách trạng thái đó. Khi chưa xác minh được danh sách lần đầu cũng không suy ra rằng dịch vụ chưa cài. |
| `openviet_gis_server` | Bản cài riêng cho phát hành bản đồ và ảnh, có quyền, dữ liệu, client đăng nhập và ảnh web riêng. Không dùng làm điểm vào dự án GIS. |

**Chọn nguồn.** Khi dịch vụ sẵn sàng và công cụ tệp được phép, người dùng có thể chuyển giữa **Dự án** và **Tệp**. Hai vùng giữ trạng thái riêng. Flycam chuyển tệp trực tiếp sang **Tệp**. Cần tiếp tục kiểm tra khi thu hồi quyền giữa phiên và khi thay bản cài.

Căn cứ tại [ServiceApps.tsx](../packages/workbench/src/ServiceApps.tsx), [ServiceWorkspace.tsx](../packages/workbench/src/ServiceWorkspace.tsx), [App.tsx](../apps/web/src/App.tsx), [HostedGis.tsx](../apps/web/src/gis/HostedGis.tsx) và [SPEC 006](../specs/006-universal-workbench/spec.md).

## Các phần tái sử dụng

| Mã hiện có | Tác dụng và giới hạn |
| --- | --- |
| [GisWorkbench.tsx](../packages/workbench/src/gis/GisWorkbench.tsx) | Đọc phiên, chọn tổ chức và dự án đang hoạt động, nhận liên kết sâu `/app/organizations/{org}/projects/{project}/map` trong web GIS. Khóa vùng theo người dùng GIS, tổ chức, dự án. Với đường dẫn chỉ định sai đích, báo lỗi. Nếu thiếu đích, hiện chọn phần tử hợp lệ đầu tiên. Cần giới hạn danh sách theo liên kết với tenant Framework trước khi chọn mặc định. |
| [api.ts](../packages/workbench/src/gis/api.ts) | `GisClient` xác minh cấu trúc phản hồi, ngữ cảnh, phiên bản nguồn và quyền thao tác. Mặc định gọi `/api/v1` bằng cookie cùng origin, từ chối chuyển hướng và không lưu cache. Gọi trực tiếp trong trang Framework sẽ trỏ vào origin Framework. |
| [useProject.ts](../packages/workbench/src/gis/useProject.ts) | Tải danh mục, mặc định hiện tối đa bốn lớp đọc được, tối đa bốn yêu cầu đồng thời khi nạp ban đầu. Tải trang tiếp theo theo yêu cầu. Hủy yêu cầu khi đổi dự án hoặc tải lại. Chỉ giữ trạng thái hiện và màu khi làm mới. |
| [projectModel.ts](../packages/workbench/src/gis/projectModel.ts) | Quản lý đối tượng chọn, bản nháp, mã thao tác, ghi và tải lại. Lọc và tìm trên phần đã tải. Khi mất phản hồi hoặc xung đột, giữ bản nháp và chặn gửi lại mù. Khi hết phiên, rời ngữ cảnh dự án. |
| [ProjectTools.tsx](../packages/workbench/src/gis/ProjectTools.tsx) | Tạo dự án và lớp thủ công. Cùng nội dung tạo lớp dùng lại mã thao tác trong hộp thoại. Tạo dự án hiện dùng tên và slug, cần đối soát khi mất phản hồi. |
| [Panels.tsx](../packages/workbench/src/gis/Panels.tsx) và [GisMap.tsx](../packages/workbench/src/gis/GisMap.tsx) | Dùng bộ điều khiển dự án cho bản đồ, danh sách lớp, thuộc tính và bảng. Có thể dùng chung thành phần vẽ thông qua ID lớp, ID đối tượng, hình học và sự kiện chọn. Các thao tác lưu vẫn phải đi qua mô hình dự án. |

**Ranh giới cần giữ khi ghép giao diện.** Đối tượng tệp có ID nội bộ theo thứ tự, ID gốc tùy chọn, lịch sử trong bộ nhớ và tệp gốc. Nguồn quản lý có ID máy chủ, sơ đồ thuộc tính, quyền, phiên bản và con trỏ trang. Dùng hai loại nguồn rõ ràng. Chỉ chia sẻ dữ liệu cần để hiển thị. Không ép lớp máy chủ thành `LocalLayer`, sinh tệp giả, gán lại ID hay đưa vào luồng xuất, lưu dự án cục bộ, công cụ phân tích hoặc AI khi chưa kiểm tra quyền. Nhãn, màu, kết quả thống kê và số đối tượng đã tải là trạng thái hiển thị. Muốn lưu kiểu hiển thị chung phải qua API bản đồ và kiểm tra phiên bản của bản đồ.

## Hợp đồng API đang được giao diện dự án dùng

Mọi đường dẫn dưới đây có tiền tố `/api/v1`. Ký hiệu `O` là `/organizations/{organization_id}` và `P` là `O/projects/{project_id}`. Đường dẫn được đối chiếu với các bộ định tuyến trong `apps/api-rust/src` của OpenVietGIS. Chưa xác minh phản hồi thật của từng bản phát hành.

| Yêu cầu | Kiểm tra và dữ liệu quan trọng | Phía Rust |
| --- | --- | --- |
| GET `/auth/login/rauthy`, GET `/auth/callback/rauthy`, GET `/me`, GET `/me/organizations` | Phiên GIS riêng. Bộ chọn dùng UUID, tên hiển thị và tổ chức đang hoạt động. | `identity.rs` |
| GET `/auth/csrf`, POST `/auth/logout` | Mỗi yêu cầu ghi của client lấy CSRF mới, gửi `X-OpenVietGIS-CSRF`. Đăng xuất GIS kết thúc phiên GIS. | `identity.rs`, `tenancy.rs` |
| GET hoặc POST `O/projects`, GET `O/effective-permissions?project_id=…` | Lọc dự án đang hoạt động đúng tổ chức. Kiểm tra `project.edit` trước khi cho sửa. Quyền tạo dự án phải do máy chủ quyết định riêng. | `tenancy.rs` |
| GET `P/layers?limit=100&after_id=…` | Đối chiếu tổ chức, dự án, nguồn, sơ đồ và quyền `feature_read`, `edit`. Mỗi quyền cần khả dụng và được cấp cho người đang đăng nhập. Vòng lặp phân trang từ chối con trỏ lặp. | `catalog.rs` |
| GET và PUT `P/map`, GET `P/map/operations/{operation_id}`, GET `P/map/history` | Đối chiếu tổ chức, dự án, phiên bản và mã thao tác. Giữ nháp khi xung đột. Áp dụng bản cũ thành nháp, chỉ ghi khi xác nhận lưu. | `catalog.rs` |
| GET `P/spatial/sources` | Phân trang theo `after_id`, đối chiếu dự án và tổ chức cho trang và từng nguồn. | `catalog.rs` |
| POST `P/sources/{source_id}/field-calculation` | Tính thử rồi mới ghi với cùng phạm vi, mã thao tác và phiên bản nguồn. Kiểm tra nguồn, trường, số dòng, mã đối tượng mẫu và biên nhận. | `editing.rs`, `field_calc.rs` |
| POST `P/layers/manual` | `operation_id` dạng UUID, tên, `geometry_family`, các trường. Kiểm tra lại mã thao tác cùng ID lớp và nguồn trả về. | `catalog_write.rs` |
| GET `P/layers/{layer_id}/features` | Gắn `content_revision`, `schema_revision`, `response_crs=4326`, `include_geometry=true`, `limit=500`, tùy chọn `after_feature_id`. Chỉ nhận đúng ngữ cảnh lớp, nguồn, phiên bản và CRS. | `catalog.rs` |
| GET `P/sources/{source_id}/changesets?limit=200` và GET chi tiết theo mã | Đối chiếu tổ chức, dự án, nguồn, mã thay đổi và dữ liệu từng thao tác. | `editing.rs` |
| POST `P/sources/{source_id}/changesets/{id}/revert` | Chỉ đảo lần mới nhất sau xác nhận. Kiểm tra trạng thái `reverted`, phiên bản, mã lần gốc và mã thao tác. Đọc lại lịch sử nếu mất phản hồi. | `editing.rs` |
| POST `P/sources/{source_id}/changesets` | Gửi `operation_id`, `base_content_revision`, `base_schema_revision` và một thao tác tạo, sửa hoặc xóa. Đối chiếu mã biên nhận, ngữ cảnh, mã thao tác, số thao tác, nguồn, phiên bản cơ sở, trạng thái `committed` và phiên bản kết quả. | `editing.rs` |

Quyền chỉnh sửa được tách thành `create`, `geometry`, `attributes`, `delete`. Giao diện hiện xét `access_actions` khi có trường này. Khi thiếu trường, client hiện dựa trên quyền sửa dự án và khả năng của lớp. Cần xác minh phiên bản API và cách xử lý quyền chi tiết trước khi mở chức năng ghi. Nếu máy chủ cần quyền riêng nhưng không cung cấp dữ liệu để xác nhận, giữ chế độ chỉ đọc. Tất cả kiểm tra bắt buộc thực hiện lại ở máy chủ. Dữ liệu mẫu `reference_fixture` không cho sửa. Giao diện giới hạn tạo và đổi hình học ở CRS gốc 4326, đúng loại hình. Khi sửa thuộc tính phải gửi đủ trường theo sơ đồ, kể cả trường cho phép null. Không suy dữ liệu bị che là giá trị rỗng.

## Tài khoản, tổ chức và công ty

1. Framework xác thực OpenViệt ID và xác định thành viên bằng cặp issuer, subject. Khi chuyển tổ chức, máy chủ cấp phiên tổ chức và giao diện xác minh qua `/api/auth/me`. ID người dùng trong danh bạ có thể khác UUID người dùng GIS. Không đối chiếu theo họ tên, email, tên tổ chức hay tên miền. Xem [SPEC 005](../specs/005-identity-and-permissions/spec.md) và [SPEC 027](../specs/027-organizations-and-identity/spec.md).
2. ERP cùng host dùng `/erp/api/`. [companyDirectory.ts](../packages/workbench/src/companyDirectory.ts) đọc danh sách công ty có quyền và [api.ts của Framework](../packages/workbench/src/api.ts) chỉ gắn `X-OVF-Company` cho yêu cầu phù hợp với phiên ERP. Không chuyển header này hay bearer Framework đến GIS. Quan hệ công ty cha con hoặc quyền lập báo cáo hợp nhất không tự cấp quyền bản đồ.
3. GIS dùng client Rauthy riêng và cookie do API GIS xác thực. `GisClient.session()` chỉ lấy UUID và tên hiển thị. Trong iframe, khi thiếu cookie, giao diện hiện có liên kết đăng nhập ở tab riêng và nút kiểm tra lại. Việc cùng dùng Rauthy chưa chứng minh hai phiên đang là một người. Đăng xuất Framework cũng cần kiểm tra tình trạng cookie GIS còn trong trình duyệt.
4. App Manager ghép tenant, mã dịch vụ, digest và origin. [gis-setup.mjs](../deploy/service-apps/gis-setup.mjs) xác nhận tài khoản đang đăng nhập để khởi tạo tổ chức có slug theo tenant. Đây là bước khởi tạo chủ sở hữu. Từ mã đã đọc chưa thấy liên kết thành viên hai chiều, ràng buộc UUID tổ chức GIS với công ty ERP hay thu hồi đồng thời. Không suy UUID tổ chức GIS từ slug.
5. Để đồng bộ, đề xuất phía máy chủ lưu liên kết đã duyệt giữa tenant, bản cài, tổ chức GIS và danh tính được xác minh ở hai phía. Nếu dùng subject riêng theo client, cần liên kết do IdP hoặc quy trình xác thực cả hai tài khoản xác nhận. Khi mở, đổi tài khoản hay đổi tenant, đối chiếu phiên thật với liên kết. Không khớp thì dừng trước khi tải danh mục, cho phép đăng nhập lại đúng tài khoản. Kiểm tra lại khi quyền thay đổi, kể cả truy cập trực tiếp origin GIS. Nếu nghiệp vụ cần giới hạn công ty, bổ sung liên kết rõ ràng giữa công ty và dự án cùng kiểm tra phía máy chủ. Trước khi có chính sách đó, quyền dự án thuộc GIS.
6. Khi chuyển danh tính, thu hồi phiên hoặc thay đổi liên kết, hủy yêu cầu đang xử lý, dỡ dữ liệu, bản nháp, phiên bản và cache của chủ thể cũ. Kiểm tra lại trước khi hiện vùng đã ẩn. Bản cũ có ví dụ xử lý ở `apps/frontend/src/session-actor.ts` và `project-access-sync.ts`. Giữ riêng dữ liệu theo người dùng, tenant, bản cài GIS, tổ chức và dự án. Không dùng cùng khóa cho hai người.

## Máy chủ và các phần còn thiếu

- [Quy trình App Manager](service-apps.md) và [compose.mjs](../deploy/service-apps/compose.mjs) mô tả PostgreSQL 18 có PostGIS, vai trò migration riêng, tài khoản runtime hạn quyền, API Rust OpenVietGIS, ổ dữ liệu tệp riêng và web GIS. Cần ảnh khớp phiên bản, migration thành công, dữ liệu dự án được phục hồi có kiểm chứng hoặc khởi tạo mới có chủ đích. Trình duyệt không kết nối trực tiếp PostGIS. Kiểm tra `/api/v1/health/ready`, phép thử nội bộ của ảnh web qua `/api/v1/ops/health/ready`, kết nối cơ sở dữ liệu, quyền vai trò, lưu trữ tệp và thử khôi phục dữ liệu tại môi trường độc lập.
- [Dockerfile.gis](../deploy/service-apps/Dockerfile.gis) tạo web `workbench`. [scripts/service-apps.mjs](../scripts/service-apps.mjs) cấu hình `/__ovf/parent` và `/__ovf/workspace` khi có origin Framework. Giới hạn `frame-ancestors` theo origin đã duyệt. Hai phía kiểm tra origin, cửa sổ gửi, mã ứng dụng và giao thức `openviet.workspace.v1`. Kênh hiện có phục vụ trạng thái, lệnh và công cụ bản đồ, chưa có đối chiếu hai phiên. Cần xác minh chính sách cookie thực tế trong trình duyệt và PWA.
- Đường dẫn sâu vào dự án đã có ở web GIS. Iframe hiện mở đường dẫn chung rồi đổi thành `/`. Nếu cần đi từ ERP đến đúng dự án trong cùng Workbench, bổ sung lệnh đặt đích đã kiểm tra và từ chối dự án không thuộc phạm vi. Không tự chuyển sang dự án đầu tiên khi người dùng chỉ định đích.
- Tách gói, client và ổ đĩa [GIS Server](cloud-gis-server.md). Việc đưa ảnh hoặc lớp từ Cloud lên máy chủ có xác nhận và quyền riêng. Không gắn cơ sở dữ liệu QA vào bản cài sản xuất.

### Khoảng cách với frontend cũ

| Năng lực cần khôi phục | Điểm đối chiếu ở OpenVietGIS `rebuild` | Việc cần làm |
| --- | --- | --- |
| Chọn dự án, lưu bản đồ và lịch sử | `apps/frontend/src/project-data.ts`, `ProjectOpenDialog.tsx`, `packages/client-sdk/src/maps.ts`, `catalog.rs` với GET/PUT `P/map`, GET `P/map/history` | Đã nối thứ tự, màu, lớp ẩn, góc nhìn, phiên bản và xung đột. Cần đối chiếu nhãn và kiểu nâng cao. |
| Nguồn và truy vấn lớn | `source-browser.ts`, `packages/client-sdk/src/spatial.ts`, `P/spatial/sources`, POST `P/layers/{layer_id}/query` và `P/saved-queries` | Nối quản lý nguồn, truy vấn trên máy chủ và phân trang. Phân biệt kết quả một trang với toàn nguồn, áp quyền trước khi tổng hợp hoặc xuất. |
| Quyền theo lớp, nhóm và vùng | `gis_access.rs` với `P/access/mine`, `P/access/rules`, `P/access/regions/mine` | Kiểm thử đọc, sửa, xuất và thu hồi ở API. Không chuyển trực tiếp vai trò Framework thành quyền sửa dự án. |
| Đồng bộ và lịch sử chỉnh sửa | `editing.rs`, `managed_sync.rs`, `packages/client-sdk/src/managed-sync.ts` | Bộ định tuyến có phiên, bootstrap, delta, sự kiện và biên nhận dưới `P/integration-hub/managed` cho luồng QGIS. Cần kiểm tra loại client, quyền, cơ chế tiếp tục và thứ tự thay đổi trước khi tái dùng cho web. Việc tải lại sau khi ghi trong `projectModel` chưa phải đồng bộ liên tục. |
| Công cụ chuyên môn | `catalog.rs` về hồ sơ CRS và VN-2000, `editing.rs` về topology, nhánh và duyệt, `routes.rs` về raster, chuyển dữ liệu và xử lý | Xác minh khả năng từng bản phát hành, quyền và dịch vụ phụ thuộc trước khi bật từng lệnh. Không coi sự hiện diện của route là bằng chứng dữ liệu hoặc tác vụ nền đã hoạt động. |

## Thứ tự khôi phục đề xuất

1. Xác minh phiên, thành viên, bản cài và dự án trên một môi trường thử độc lập. Đọc danh mục và một trang dữ liệu bằng tài khoản chỉ đọc. Chưa cho phép ghi, xuất hoặc công bố.
2. Dùng chung lớp hiển thị trong gói GIS và chế độ tệp. Tách mô hình dữ liệu quản lý khỏi `HostedGis`, đưa ID, trạng thái trang và quyền vào các bảng chi tiết. Cùng một dự án phải giữ đúng lựa chọn khi chuyển ứng dụng.
3. Bật tạo lớp và ghi đối tượng sau khi kiểm thử xung đột và thu hồi quyền. Nối truy vấn, xuất và lưu kiểu hiển thị bằng quyền riêng của từng chức năng.
4. Kiểm tra hợp đồng của luồng sự kiện, thao tác ngoại tuyến và tác vụ nền riêng trước khi bật. Chỉ tuyên bố khôi phục chức năng đã qua kiểm thử trên nguồn tương ứng.

## Kết quả trên môi trường riêng

Chromium và API Rust GIS cùng PostGIS thử đã tạo lớp và điểm, mở lại bản đồ ở phiên khác, giữ nháp khi ghi đồng thời và khôi phục cấu hình v1 thành v3. Dữ liệu điểm vẫn còn. Nhà cung cấp OIDC dùng danh tính mô phỏng. Tài khoản trùng tên nhưng khác mã định danh, mã khởi tạo dùng lại và người ngoài tổ chức đều bị từ chối. Cần xác nhận đăng nhập thực tế với OpenViệt ID và phạm vi truy cập tại cổng dịch vụ trước khi mở cho tổ chức.

## Kiểm thử chấp nhận

| Ca | Kết quả cần đạt |
| --- | --- |
| Cài đặt và dịch vụ | Thử tổ chức chưa cài, bản cài đang thiết lập, sẵn sàng, bị tắt, mất liên lạc và sai origin. Chỉ đúng trạng thái cho phép mới mở đúng nguồn. Thay đổi trạng thái khi đã mở phải dỡ phiên quản lý không còn hợp lệ. |
| Đúng người, đúng tổ chức | Hai người dùng, hai tenant, cookie GIS còn từ người trước và cùng email khác issuer. Sai người hoặc sai tổ chức phải bị chặn trước khi tải lớp. Kiểm tra cả liên kết trực tiếp, đổi tenant, đăng xuất, F5 và tab đang ẩn. |
| Quyền công ty và dự án | Tài khoản đa công ty, chỉ được phép một dự án và một lớp. Thay đổi công ty, quyền ERP hoặc vai trò Framework không được mở rộng quyền GIS. Thu hồi quyền khi đang mở phải chặn lần đọc, ghi và xuất tiếp theo. |
| Dữ liệu thật | Tạo dự án thử, lớp thủ công, điểm và thuộc tính. Dùng tài khoản khác đọc lại sau tải lại và khởi động lại dịch vụ. Kiểm tra trong PostGIS riêng bằng công cụ quản trị được phép. Thử nguồn gốc CRS khác 4326, trường bị giới hạn, lớp chỉ đọc và ngữ cảnh trả về sai. |
| Phân trang | Dùng trên 100 lớp hoặc trên 500 đối tượng, con trỏ lặp và thay đổi phiên bản giữa hai trang. Không ghép hai ảnh chụp nguồn khác phiên bản. Báo rõ số đã tải khi lọc, thống kê và xuất. |
| Ghi đồng thời | Hai người sửa cùng nguồn, mất biên nhận, CSRF sai, phiên hết hạn. Không ghi đè hoặc tự phát lại thao tác chưa rõ kết quả. Giữ bản nháp để đối chiếu trong đúng phiên còn quyền. |
| Bàn làm việc | Mở GIS từ Framework, chuyển ứng dụng rồi quay lại. Cùng thanh điều hướng, một vùng bản đồ, đúng dự án, không lẫn bản nháp. Tệp cục bộ chỉ được chuyển hoặc công bố khi có hành động rõ ràng. |

**Bằng chứng hiện có.** Đã chạy `node --experimental-strip-types --test packages/workbench/tests/gis-api.test.mjs` trong vùng phát triển riêng, đạt 7/7 với phản hồi mô phỏng. [gis-workbench.mjs](../e2e/gis-workbench.mjs) và [service-workspaces.mjs](../e2e/service-workspaces.mjs) là điểm bắt đầu để kiểm tra giao diện và kết nối khung. Đợt rà soát này chưa chạy các ca bằng Rauthy và PostGIS thật, chưa kiểm tra môi trường đang phục vụ người dùng, chưa chuyển dữ liệu và chưa thay đổi cấu hình triển khai.

## Kiểm tra phân tích dự án trên i7

Đã chạy trong mạng phát triển riêng với PostgreSQL, PostGIS 3.7, API Rust `277af6f` và nhà cung cấp OIDC giả lập. Không dùng dữ liệu tổ chức thật. Bài thử `e2e/gis-processing.lab.mjs` nhận trang Playwright đăng nhập trên loopback, origin và phạm vi dự án trắng dùng một lần. Hàm tạo sáu lớp thử rồi gọi từng thuật toán qua GisClient, đọc lại lớp kết quả, đối chiếu số lượng và kiểm tra một số kết quả mẫu. 31/31 tác vụ thành công. Gửi lại cùng mã tạo vùng đệm trả đúng tác vụ cũ. Thay sai phiên bản đầu vào trả 409 và không sinh tác vụ.

Bốn luồng đã chạy từ giao diện với API thật gồm tạo vùng đệm, đếm điểm trong vùng, trọng tâm và chuyển sang EPSG:3857. Kiểm thử này không xác nhận độ chính xác trắc địa cho VN-2000, tải lớn, từng thuật toán so với QGIS hay quyền truy cập trên production. Cần kết nối danh tính và giới hạn tổ chức trước khi bật dịch vụ.

## Tích hợp cùng nguồn trong Framework

`OnlineGis` dùng các bảng và mô hình dự án của GIS qua `WorkspaceStack`. Dịch vụ phiên chuyển tiếp các API dự án, lớp thủ công, đối tượng, lịch sử bản đồ và công cụ PostGIS. Mỗi yêu cầu ghi qua GIS vẫn dùng CSRF. API chỉ thử lại yêu cầu đọc khi làm mới phiên. Trạng thái GIS bị gỡ khi quyền truy cập hết hiệu lực. Dịch vụ GIS đã cài theo tổ chức, kể cả khi bị tắt, vẫn được ưu tiên để tránh đổi nguồn dữ liệu.

Đã thử với danh tính Framework mô phỏng, API Rust bản 277af6f và cơ sở dữ liệu PostGIS tách biệt. Bao gồm kích hoạt, chặn sai tổ chức và chủ sở hữu, thu hồi phiên, tạo lớp và điểm, lưu cấu hình rồi tải lại. Các thử nghiệm này chưa xác nhận đăng nhập thật trên máy chủ khách hàng.
