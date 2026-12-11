# Tích hợp các ứng dụng OpenViet

## Phạm vi và quyền sở hữu

| Hệ thống | Sở hữu dữ liệu và thao tác |
| --- | --- |
| OpenViet Framework | Tổ chức trong Workbench, danh mục ứng dụng, hồ sơ theo metadata, workflow, thông báo và phân quyền nghiệp vụ do Framework quản lý. |
| OpenVietGIS | Tổ chức GIS, dự án, lớp, đối tượng không gian, hệ tọa độ, dữ liệu khảo sát và quyền trên tài nguyên GIS. |
| OpenViet ERP | Nhân sự, đề nghị chi, duyệt chi, ghi sổ và đảo bút toán. ERP dùng Workbench Framework qua API mở rộng hiện có. |
| App chuyên biệt | CAD, OCR và ký số quản lý quy trình, dữ liệu và quyền của app tương ứng. |

Module biểu mẫu và duyệt có thể dùng chung Framework. Module thao tác không gian nằm trong Workbench GIS. App có engine hoặc sổ nghiệp vụ riêng tích hợp qua API, liên kết và sự kiện có phiên bản. Một module nhẹ có thể dùng chung backend của ứng dụng chủ.

## Danh mục, tổ chức và danh tính

Cổng ứng dụng chỉ hiển thị app được bật cho tổ chức và phù hợp với vai trò của người dùng. Quyền hiện card và quyền vào dữ liệu là hai quyết định độc lập. App đích áp quyền của chính nó khi mở link, tải dữ liệu và thực hiện thao tác.

Ánh xạ tổ chức phải được quản trị có thẩm quyền duyệt. Một ánh xạ có khóa `(framework_tenant_id, app_id, target_organization_id)`, trạng thái và lịch sử duyệt. Quyền dự án, lớp và trường GIS tiếp tục dựa vào GIS. Quyền sổ cái và công ty kế toán tiếp tục dựa vào ERP.

Pilot mở ứng dụng bằng các phiên hiện có. Đích SSO dùng một IdP, đăng ký client, audience, callback và phiên riêng cho từng app. Khi chuyển issuer, liên kết tài khoản theo định danh đã xác minh và giữ nguyên ID nội bộ, vai trò, lịch sử và quyền. Chạy lập kế hoạch, đối chiếu xung đột, xác minh bằng tài khoản thử trước khi chuyển. Đăng xuất và thu hồi quyền phải được kiểm ở từng app, cả với màn hình và luồng sự kiện đã mở.

## Hợp đồng ERP ↔ GIS

Tham chiếu dự án phiên bản 1 mang các trường sau.

```json
{
  "version": 1,
  "organization_id": "11111111-1111-4111-8111-111111111111",
  "project_id": "22222222-2222-4222-8222-222222222222"
}
```

Các giá trị trên là UUID giả lập. Mỗi app tổng hợp URL từ origin HTTPS do người vận hành cấu hình và các ID đã kiểm tra. ERP mở GIS tại `/app/organizations/{organization_id}/projects/{project_id}/map`. Chiều ngược lại mở trang gốc ERP với `ovg_org` và `ovg_project` làm gợi ý chọn dự án. URL chỉ mang ID. Người dùng chọn phiếu và xác nhận trong ERP, còn GIS xác thực truy cập hiện hành khi người dùng mở dự án. Việc có tham chiếu trong ERP chỉ xác nhận ánh xạ được cấp cho tenant ERP. Phê duyệt kết quả khảo sát và quyền đọc dữ liệu tiếp tục thuộc GIS.

Pilot dùng một dự án giả lập và một phiếu chi khảo sát nháp. Người dùng vào ERP, chọn phiếu được sửa, sau đó gắn dự án thuộc ánh xạ tenant. Cùng một lần xác nhận được gửi lại sẽ giữ một liên kết. Người duyệt mở dự án nếu được GIS cấp quyền rồi quay lại ERP để duyệt. Bản ghi đã gửi duyệt giữ tham chiếu đã liên kết.

Phiên bản tham chiếu đối tượng là bước tiếp theo. Hợp đồng đó cần ID lớp/đối tượng, revision nội dung và schema, CRS nếu có thông tin hình học, cùng bằng chứng đọc phiên bản tại nguồn. PDF hoặc dữ liệu đã duyệt phải lưu dấu vết phiên bản được dùng. Khi GIS báo revision cũ hoặc mất quyền, ERP hiển thị trạng thái tương ứng.

## Hộp việc và xử lý liên ứng dụng

Trong Framework, mở **Cổng cá nhân → Hộp việc** để xem việc được giao. API `GET /api/work-inbox` xét 50 lượt giao gần nhất cho tài khoản trong tenant hiện tại. Mỗi hồ sơ được kiểm tra lại quyền đọc trước khi đưa vào kết quả. Hồ sơ đã xóa hoặc bị thu hồi quyền sẽ biến mất khi làm mới. Tài khoản có quyền Workbench có thể mở thẳng hồ sơ từ mục việc.

Webhook giữ biên nhận thành công theo từng đích. Khi thử lại một sự kiện, worker bỏ qua đích đã có biên nhận. Đích nhận vẫn cần xử lý lặp an toàn theo event ID: nếu kết nối đứt hoặc worker dừng giữa lúc đích xử lý và lúc lưu biên nhận, sự kiện có thể được gửi lại.

CSV xuất từ cột số giữ nguyên số âm và độ chính xác dạng thập phân. Các cột văn bản vẫn được xử lý để trình bảng tính mở nội dung dưới dạng chữ. Báo cáo nhóm theo trường tên `count` giữ giá trị nhóm ở `count` và trả số bản ghi trong `record_count`. Kết quả CSV đã lưu vẫn có thể tải theo định dạng ban đầu. Nếu báo cáo đang chạy báo rằng cột đầu ra đã thay đổi, tạo báo cáo mới với cùng bộ lọc.

Người lập có thể chọn **Nhân bản thành bản nháp**, chỉnh dữ liệu và lưu. Nhật ký tạo bản nháp ghi ID và phiên bản hồ sơ nguồn. Nếu nguồn thay đổi trong lúc soạn, mở lại nguồn và thực hiện nhân bản từ phiên bản hiện hành.

Trong tab **Trao đổi & Giao việc**, dòng thời gian Framework sắp xếp bình luận, lượt giao và thao tác hồ sơ theo thời điểm. Các thao tác hồ sơ yêu cầu quyền Audit. API chỉ trả thông tin của hoạt động cần hiển thị. Nội dung snapshot chi tiết nằm ở tab Lịch sử Audit với quyền tương ứng.

Trong **Tác vụ dữ liệu**, bật **Chỉ xem tác vụ cần xử lý** để lọc đầu việc tạm dừng, thất bại hoặc đã xong có lỗi theo dòng. Mã tác vụ để đối chiếu log. Tác vụ tạm dừng có thể chạy tiếp từ checkpoint. Khi tệp nhập vẫn có dòng lỗi, tải danh sách lỗi, sửa các dòng tương ứng rồi nhập chúng trong tác vụ mới.

Khi nhập XLSX vào trường ngày giờ, điền UTC offset của bảng tính nếu các ô chưa có múi giờ. Ví dụ, điền `+07:00` khi giờ trong tệp được ghi theo giờ Việt Nam. Offset áp dụng khi kiểm tra mẫu, khi ghi dữ liệu và khi chạy tiếp từ checkpoint. Ngày thuần túy và giá trị đã ghi offset được giữ nguyên. Nếu tệp có lẫn nhiều múi giờ, dùng timestamp RFC 3339 với offset riêng trên từng dòng.

Để cập nhật bản nháp từ CSV/XLSX, mở tab **Nhập CSV / XLSX**, chọn **Cập nhật bản nháp theo cột id và version**, rồi bấm **Xuất mã và phiên bản bản nháp**. Tệp xuất chứa hai cột `id` và `version` theo bộ lọc danh sách và quyền hiện hành. Thêm các cột cần đổi, tải tệp lên, ánh xạ và kiểm tra từng dòng trước khi ghi. Giới hạn nhập là 5 MiB và 5.000 dòng. Cột bỏ trống giữ dữ liệu cũ, trừ cột văn bản được ánh xạ đang gửi giá trị rỗng. Ô bảng con có dữ liệu chứa mảng JSON thay toàn bộ bảng con. Dòng đã ghi hoặc bản ghi có phiên bản mới sẽ báo xung đột khi gửi lại. Tải danh sách lỗi và đối chiếu phiên bản hiện tại trước khi sửa tiếp.

Trong **Workflow Designer**, quản trị viên có thể chọn Custom DocType rồi mở **Mẫu chi khảo sát**. Xem lại vai trò lập và duyệt trước khi bấm **Lưu Workflow**. Người duyệt có thể trả hồ sơ về nháp kèm lý do. Người lập hồ sơ phải chuyển bước duyệt cho người khác. Lưu mẫu dùng quy tắc phiên bản của DocType hiện hành. Phiếu kế toán và liên kết dự án vẫn được quản lý ở ERP.

Trên từng chuyển bước, chọn **Thông báo trong ứng dụng cho người tạo** nếu cần báo người lập hồ sơ. Thông báo được nhìn thấy sau khi giao dịch chuyển bước thành công. API kiểm phiên bản hồ sơ khi nhận lại cùng yêu cầu chuyển bước.

Chế độ cây nhận UUID, số chứng từ và trường khóa cha đã cấu hình. Hồ sơ cha được lấy trong cùng tập kết quả đã áp quyền và bộ lọc. Khi tập kết quả thiếu cha, cây đánh dấu hồ sơ con để người dùng kiểm tra.

Trong **Developer Studio**, mở một DocType rồi vào **Tùy biến biểu mẫu** để đổi nhãn và nhóm trường theo tổ chức. Cấu hình lưu cùng phiên bản schema và ghi lịch sử chỉnh sửa. Khi schema tăng phiên bản, Workbench dùng nhãn chuẩn cho đến khi quản trị viên cập nhật tùy biến. Bấm **Khôi phục cấu hình chuẩn** rồi **Lưu tùy biến** để áp dụng lại cách hiển thị ban đầu.

Trong **Website & Portal**, mục **Giá trị cố định (JSON)** nhận các trường do máy chủ điền. Dùng tên trường chưa chọn ở phần thu thập và giữ đúng kiểu metadata. Biểu mẫu công khai áp dụng các điều kiện hiển thị, bắt buộc và chỉ đọc khi toàn bộ trường phụ thuộc có trên biểu mẫu. Điều kiện liên quan trường nội bộ vẫn do máy chủ kiểm tra.

### Hợp đồng mở rộng

Hộp việc đọc việc của người đang đăng nhập. Item mang ID ổn định, nguồn, loại việc, trạng thái, tiêu đề có phạm vi hiển thị và đường dẫn về đúng hồ sơ. App chủ kiểm tra lại quyền trước khi mở hoặc đổi trạng thái. Hộp việc phải phân biệt nguồn đã cập nhật và nguồn tạm thời chưa đồng bộ.

Dòng thời gian chỉ hiển thị sự kiện đã được phép xem. ID tương quan nối dấu vết giữa hai hệ. Với đồng bộ nền, app nguồn phát sự kiện sau khi giao dịch commit. App nhận khử trùng bằng tenant, ID nguồn và ID sự kiện. Trạng thái phải đi theo thứ tự phiên bản, với lỗi có thể tra cứu và thử lại. Chỉ lưu nội dung cần thiết cho thao tác hiển thị.

Màn hình lỗi dùng trạng thái tiến trình từ nguồn có thẩm quyền. Với file nhập, người dùng cần xem lỗi theo dòng, tải phần bị từ chối và chạy lại theo hợp đồng idempotency của nguồn. Với webhook, theo dõi từng đích và mã sự kiện. Quyền xem lỗi và thử lại được kiểm tại API nguồn.

Màn hình chẩn đoán quyền là phép kiểm chỉ đọc cho quản trị viên trong cùng tenant. Kết quả gồm thao tác, hạn chế theo quyền và phạm vi nguồn, có nhật ký người yêu cầu. Kết quả không cấp phiên hoặc quyền của người được kiểm.

## Nghiệm thu GitHub Actions và staging

Pin SHA của từng repo và digest ảnh khi chạy staging. Sử dụng dữ liệu tổng hợp, hai tenant và tài khoản riêng cho người lập, người duyệt, người chỉ đọc và người bị thu hồi quyền. Tái hiện ít nhất các ca sau:

1. App đã đăng ký xuất hiện đúng vai trò và tổ chức. Mở URL trực tiếp vẫn qua kiểm tra quyền app đích.
2. Mở đúng dự án GIS từ phiếu ERP. Sai tenant, dự án ngoài ánh xạ và quyền đã thu hồi bị từ chối. Link và log chỉ chứa ID cần dùng.
3. Liên kết nháp cùng payload khi retry cho một kết quả. Đổi dự án, bản ghi stale hoặc trạng thái đã duyệt được xử lý theo quy tắc phiên bản của API.
4. Hộp việc và timeline chỉ mang dữ liệu mà người xem còn quyền. Mất quyền hoặc nguồn không khả dụng có trạng thái rõ.
5. Khi thử lại, queue bỏ qua đích đã có biên nhận. Đích nhận dùng event ID để giữ một hiệu ứng kể cả khi phản hồi bị mất. Giao diện phân biệt lỗi định danh, mất quyền và nguồn tạm thời chưa sẵn sàng.
6. Khôi phục staging từ PostgreSQL, tệp và danh tính. Kiểm tra lại vai trò ứng dụng, dữ liệu hai tenant, file hash và khả năng quay về phiên bản trước.

## Hướng dẫn cấu hình và vận hành

1. Trong Framework, khai báo link app đã xuất bản cho đúng tổ chức và vai trò. Dùng URL HTTPS của app đích.
2. Trên staging ERP, người vận hành chỉ nạp ánh xạ tenant/dự án giả lập. Kiểm rằng dự án đúng trước khi bật module Chi khảo sát GIS.
3. Trên staging GIS, cấu hình ERP origin đã duyệt cho nút mở đề nghị chi. Mở dự án bằng tài khoản khảo sát và kiểm bản đồ còn truy cập được.
4. Dùng tài khoản ERP có quyền trên phiếu để kiểm link hai chiều. Ghi SHA, digest, mã run và kết quả từng ca vào PR.
5. Khi cần ngừng tích hợp, tắt origin/ánh xạ tương ứng và gỡ card đã xuất bản. Dữ liệu và hồ sơ đã liên kết được giữ phục vụ audit. Khôi phục ảnh đã nghiệm thu nếu phiên bản mới gặp lỗi.

## Trạng thái ứng viên và bằng chứng kiểm thử

| Ứng dụng | Phạm vi kiểm và tài liệu |
| --- | --- |
| GIS | Mã nguồn `dc6efbfa1` qua kiểm thử đơn vị, build và Chromium với cấu hình mặc định. Đặt `VITE_OVG_ERP_ORIGIN` khi build để bật nút chi khảo sát. [GitHub E17](https://github.com/nguyentrieu210/OpenVietGis/actions/runs/48742320699), [Cấu hình GIS](https://github.com/nguyentrieu210/OpenVietGis/blob/dc6efbfa1339e6892244d3ead706dbd956db100f/docs/integration/erp-survey-project-link.md) |
| ERP | Mã nguồn `947f825f` qua CI và staging Docker với PostgreSQL. API ghi sau xác nhận, kiểm quyền hai tenant và bảo toàn liên kết sau khôi phục. Chromium dùng bản dựng GIS đã pin, phản hồi GIS mô phỏng và phiên phát triển tổng hợp. [CI ERP](https://github.com/nguyentrieu210/OpenViet-ERP/actions/runs/48744711970), [Staging ERP](https://github.com/nguyentrieu210/OpenViet-ERP/actions/runs/48744711984/job/149845327139), [Cấu hình ERP và test liên ứng dụng](https://github.com/nguyentrieu210/OpenViet-ERP/blob/947f825f0c153b957ac91473590c5a7874ddf7c5/docs/gis-expense-reference.md) |
| Framework | Kiểm tra kết quả GitHub Actions tương ứng đúng commit đầu PR, gồm Rust, build web, PostgreSQL RLS, Chromium và Docker. Khi có commit mới, dùng kết quả của commit mới để quyết định phát hành. [Framework PR #6](https://github.com/nguyentrieu210/OpenViet-Framework/pull/6) |

## Phạm vi triển khai và tiêu chí cần đóng

| Hạng mục | Ứng viên hiện tại | Tiêu chí tiếp theo |
| --- | --- | --- |
| Form và không gian theo vai trò | Chỉnh nhãn, nhóm trường theo tenant, giữ phiên bản và audit. Không gian chia sẻ các lối tắt DocType có quyền truy cập, giữ bố cục Dockview cá nhân. | Thêm trường tùy biến vào DocType đã cài, phân phối khối báo cáo theo vai trò và di chuyển cấu hình qua nhiều tenant. |
| Excel và báo cáo | Số thập phân âm, nhóm `count`, offset XLSX và cập nhật nháp ở đúng phiên bản trong giới hạn nhập nhanh. | Roundtrip XLSX lớn, đối chiếu báo cáo PDF theo nghiệp vụ và cập nhật riêng dòng con theo ID khi cần. |
| Quyền theo thao tác | Import, Export, Print và Report có cấu hình riêng theo vai trò. Các luật cũ kế thừa quyền hiện có. Cập nhật Excel cần cả Import và quyền sửa hồ sơ. | Đối chiếu quyền vận hành với các vai trò và mẫu hồ sơ dùng thật trên staging. |
| Tác vụ và quyền | Lọc tác vụ cần xử lý, tiếp tục từ checkpoint; chẩn đoán quyền đọc có audit; webhook thử lại từng đích; workflow hỗ trợ thông báo nội bộ cho người tạo. | Mở rộng bộ thao tác của chẩn đoán quyền và hành động workflow được cấu hình, rồi theo dõi tác vụ từ các app ngoài. |
| Hộp việc và dòng thời gian | Hộp việc Framework áp quyền đọc hiện hành. Dòng thời gian Framework hợp nhất lượt giao, bình luận và Audit được phép xem. | Nối sự kiện khảo sát và duyệt chi bằng ID tương quan, nghiệm thu thứ tự, retry và thu hồi quyền ở nguồn. |
| Mẫu nghiệp vụ | Mẫu quy trình chi khảo sát có xem trước, yêu cầu bổ sung có lý do và duyệt tách người lập. | Phân phối cả mẫu hồ sơ, vai trò, dữ liệu thử và cấu hình ánh xạ dưới cùng phiên bản. |
| Phiên bản app theo tenant | Marketplace xem trước version/digest, phụ thuộc, quyền và entitlement từ cùng cơ chế kiểm của installer. | Phục vụ nhiều phiên bản runtime song song theo tenant, dry-run fixtures/patches rồi kiểm nâng cấp và quay lui. |
| Di chuyển từ Frappe | Một ca tổng hợp giữ mã nguồn, Link, bảng con, số tiền và SHA-256 tệp. [Quy trình di chuyển mẫu](frappe-survey-migration.md) | Phân tích một bộ xuất thực tế, chuyển lịch sử, tài liệu đính kèm và hồ sơ đã khóa theo bảng ánh xạ được duyệt. |
| Xác thực liên ứng dụng | Tham chiếu dự án và liên kết qua phiên của từng app. | Nghiệm thu trên hai host staging với IdP thật, phân quyền GIS thật, URIs đăng nhập đã đăng ký và thu hồi quyền. Sau đó mới mở rộng ra tham chiếu đối tượng và revision. |

## Tài liệu đối chiếu

- Hợp đồng cho giai đoạn dùng IdP thật, đồng bộ sự kiện và nhiều phiên bản ứng dụng. [Đồng bộ nghiệp vụ và nâng cấp ứng dụng theo tenant](ecosystem-events-and-upgrades.md)
- Frappe lưu phần tùy biến DocType theo từng site ở lớp metadata và cho phép xuất cấu hình để phân phối cùng app. [Customizing DocTypes](https://docs.frappe.io/framework/user/en/basics/doctypes/customize)
- Frappe định nghĩa quyền in, báo cáo, nhập và xuất độc lập trên từng DocType, đồng thời lọc khối Workspace theo quyền đọc. [Users and Permissions](https://docs.frappe.io/framework/user/en/basics/users-and-permissions), [Workspaces](https://docs.frappe.io/framework/user/en/desk/navigation/workspace)
- `bench migrate` cập nhật schema, chạy patches và đồng bộ fixtures, thành phần giao diện và phiên bản app. [Bench migrate](https://docs.frappe.io/framework/user/en/bench/reference/migrate)
