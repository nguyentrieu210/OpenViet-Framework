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

Để cập nhật bản nháp từ CSV/XLSX, xuất hoặc chuẩn bị cột `id` và `version`, mở tab **Nhập CSV / XLSX**, rồi chọn **Cập nhật bản nháp theo cột id và version** trước khi tải tệp. Ánh xạ cột cần chỉnh và kiểm tra kết quả từng dòng trước khi ghi. Giới hạn của luồng này là 5 MiB và 5.000 dòng. Cột bỏ trống giữ dữ liệu cũ, trừ cột văn bản được ánh xạ đang gửi giá trị rỗng. Ô bảng con có dữ liệu chứa mảng JSON thay toàn bộ bảng con. Dòng đã ghi hoặc bản ghi có phiên bản mới sẽ báo xung đột khi gửi lại. Tải danh sách lỗi và đối chiếu phiên bản hiện tại trước khi sửa tiếp.

Trong **Workflow Designer**, quản trị viên có thể chọn Custom DocType rồi mở **Mẫu chi khảo sát**. Xem lại vai trò lập và duyệt trước khi bấm **Lưu Workflow**. Người duyệt có thể trả hồ sơ về nháp kèm lý do. Người lập hồ sơ phải chuyển bước duyệt cho người khác. Lưu mẫu dùng quy tắc phiên bản của DocType hiện hành. Phiếu kế toán và liên kết dự án vẫn được quản lý ở ERP.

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

## Trình tự mở rộng

- An toàn khi xuất bản schema/workflow và kiểm tra quyền trên các luồng dữ liệu trước khi đưa người dùng vào pilot.
- Tùy biến form trên app đã cài, workspace theo vai trò, nhập cập nhật Excel, mẫu in và phân quyền theo thao tác dùng các hợp đồng Framework đang có.
- Hộp việc, timeline, bộ mẫu nghiệp vụ và chẩn đoán quyền bổ sung theo các ca nghiệp vụ có thể nghiệm thu, bắt đầu với chi khảo sát.
- Quản lý app theo version/digest, xem trước patch theo tenant và di chuyển một app mẫu từ Frappe sau khi luồng nâng cấp an toàn được xác nhận.
- Chạy mẫu di chuyển tuần tự và đối chiếu mã nguồn, Link, bảng con, số tiền và hash tệp. [Quy trình di chuyển mẫu hồ sơ khảo sát](frappe-survey-migration.md)

| Hạng mục | Phạm vi cần nghiệm thu |
| --- | --- |
| Tùy biến form và workspace theo vai trò | Overlay trên DocType đã cài giữ version gốc, có lịch sử và hoàn tác. Quản trị viên chia sẻ layout cho vai trò trong tenant rồi kiểm lại lúc người dùng mở. |
| Quyền theo thao tác | Phân quyền rõ cho nhập, xuất, in và xem báo cáo. Kiểm qua API và UI, gồm người chỉ đọc và tài khoản portal. |
| Excel và báo cáo | Roundtrip Unicode, số thập phân, timestamp và bảng con. Nhập cập nhật dùng ID và version, có xem trước và kết quả lỗi từng dòng. Aggregate và xuất PDF được đối chiếu với dữ liệu gốc. |
| Tự động hóa sau commit | Action có kiểu, khoanh quyền chạy job và dùng idempotency key. Khi lỗi, người có quyền thấy trạng thái và thực hiện lại theo hợp đồng nguồn. |
| Dòng thời gian và Hộp việc liên app | Nguồn GIS phát việc khảo sát và ERP phát việc duyệt phiếu. Hộp việc chỉ nhận ngữ cảnh mà chủ thể được xem. Kiểm thu hồi quyền, sự kiện đến sai thứ tự và retry. |
| Chẩn đoán quyền | Kiểm tra một chủ thể và một hồ sơ trong cùng tenant, chỉ ra phạm vi quyền, lưu audit và kiểm dữ liệu ẩn. |
| Mẫu nghiệp vụ | Mẫu khảo sát kèm chi phí có bản xem trước, dữ liệu ví dụ, vai trò và luồng duyệt. Cài lại cùng phiên bản giữ nguyên kết quả. |
| Phiên bản app theo tenant | Gói ký bằng digest, phân giải phụ thuộc theo phiên bản đã cài, dry-run fixtures/patches và thử nâng cấp, quay lui trên tenant staging. |
| Di chuyển từ Frappe | Di chuyển một app mẫu gồm schema, document có Link/bảng con, tệp và lịch sử. Đối chiếu số lượng, khóa tham chiếu, hash tệp, quyền và báo cáo. |

## Tài liệu đối chiếu

- Frappe lưu phần tùy biến DocType theo từng site ở lớp metadata và cho phép xuất cấu hình để phân phối cùng app. [Customizing DocTypes](https://docs.frappe.io/framework/user/en/basics/doctypes/customize)
- Frappe định nghĩa quyền in, báo cáo, nhập và xuất độc lập trên từng DocType, đồng thời lọc khối Workspace theo quyền đọc. [Users and Permissions](https://docs.frappe.io/framework/user/en/basics/users-and-permissions), [Workspaces](https://docs.frappe.io/framework/user/en/desk/navigation/workspace)
- `bench migrate` cập nhật schema, chạy patches và đồng bộ fixtures, thành phần giao diện và phiên bản app. [Bench migrate](https://docs.frappe.io/framework/user/en/bench/reference/migrate)
