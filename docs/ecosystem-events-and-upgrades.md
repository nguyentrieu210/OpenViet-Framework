# Đồng bộ nghiệp vụ và nâng cấp ứng dụng theo tenant

Bản tham chiếu hiện tại lưu UUID tổ chức và dự án GIS trong ERP. Hộp việc và dòng thời gian hiện đọc hồ sơ do Framework quản lý. Hợp đồng dưới đây dùng cho giai đoạn nối các dịch vụ nguồn của pilot chi khảo sát.

## Nhận sự kiện và xem biên nhận

Framework có endpoint `POST /api/ecosystem/sources/{id}/events`. Cấu hình biến `OVF_ECOSYSTEM_SOURCES` thành danh sách các nguồn đã được duyệt. Mỗi mục có `id`, UUID `tenant_id` ở Framework, `source` là `erp` hoặc `gis`, UUID `source_tenant_id` và `signing_secret` riêng. Dùng ID khác khi thiết lập một ánh xạ mới. Khi xoay khóa cho cùng ánh xạ, giữ nguyên ID và cập nhật đồng thời hai phía.

Ký đúng byte của JSON bằng HMAC SHA-256 trong header `X-OVF-Signature: sha256=<64 ký tự hex>`. Payload v1 chứa `version`, `source_tenant_id`, `id`, `resource_id`, `resource_version`, `kind` và `occurred_at`. GIS dùng `survey_assigned` và `survey_completed`. ERP dùng nhóm `expense_*` theo trạng thái quy trình phiếu chi. Bên nhận ghi một biên nhận bền vững cho mỗi event, trả 201 khi ghi mới, 200 khi nhận lại cùng nội dung và 409 khi xung đột ID hoặc phiên bản. Khi sự kiện cũ đến muộn, lịch sử đã ghi ở phiên bản mới vẫn được giữ.

Để thử với ERP đã có webhook, cấu hình `accept_erp_outbox: true` cho nguồn ERP rồi đăng ký đích HTTPS với loại `document.workflow_transitioned`. Adapter nhận phiếu `erp_core.ExpenseClaim` và đối chiếu `payload.action` có tiền tố `workflow:` với `payload.workflow_state`, theo định dạng outbox của Framework v1.2.1 mà ERP đang ghim. Payload webhook cũ chuyển cả người thực hiện và ghi chú qua TLS. Bên nhận loại bỏ các trường này trước khi ghi. Dùng payload v1 nếu vận hành yêu cầu chỉ chuyển metadata. GIS có hợp đồng v1 để tích hợp bộ phát sự kiện từ quy trình khảo sát.

Quản trị viên gọi `GET /api/admin/ecosystem/sources` rồi xem `/api/admin/ecosystem/sources/{id}/receipts?limit=50`. Biên nhận hiển thị mã và giờ nhận, với phân quyền theo tenant. Hộp việc của người dùng tiếp tục lấy quyền đọc từ nguồn khi bổ sung tích hợp truy cập hồ sơ.

## Danh tính và quyền giữa các ứng dụng

- Xác nhận từng bộ ánh xạ tổ chức giữa Framework, GIS và ERP trước khi bật chức năng. Mỗi hệ dùng ID nội bộ và lịch sử riêng. Khóa liên kết danh tính là issuer và subject đã xác minh. Khi chuyển issuer, lập bản đối chiếu rồi kiểm lại từng quyền theo tổ chức, vai trò và hồ sơ.
- Mỗi client đăng nhập có audience và callback riêng. Lệnh từ trình duyệt luôn kiểm quyền ở ứng dụng đích. Tác vụ nền dùng định danh dịch vụ với phạm vi đọc hoặc ghi cụ thể theo tenant. Mã dự án và ID hồ sơ giúp xác định tài nguyên.
- Tham chiếu lớp hoặc đối tượng GIS bổ sung project, layer, feature và revision. Nếu cần lưu hình học, nguồn cung cấp CRS và hash của bản được dùng. Người duyệt mở đúng revision trong phạm vi quyền còn hiệu lực. ERP quản lý trạng thái phiếu, phê duyệt và hạch toán bằng quy trình riêng.

## Hộp việc, dòng thời gian và retry

1. GIS phát lượt giao khảo sát hoặc trạng thái nghiệm thu vào outbox cùng giao dịch ghi nguồn. ERP phát yêu cầu duyệt chi, kết quả duyệt và thay đổi tham chiếu theo cách tương tự.
2. Sự kiện có định danh nguồn, tenant, loại, phiên bản hợp đồng, mã sự kiện, ID và phiên bản tài nguyên, thời điểm commit. Giữ văn bản nghiệp vụ, hình học, thông tin tài chính và tệp ở ứng dụng sở hữu. Bên nhận dùng ánh xạ đã duyệt để xác định tenant đích.
3. Bên nhận lưu biên nhận theo app nguồn, tenant nguồn và event ID trong cùng giao dịch cập nhật trạng thái. Khi nhận lại cùng dữ liệu, trả kết quả cũ. Một event ID xuất hiện với nội dung khác cần được đưa vào hàng kiểm tra. Nếu sự kiện đến sai thứ tự, dùng phiên bản tài nguyên để loại dữ liệu cũ hoặc yêu cầu nguồn gửi ảnh chụp mới.
4. Người dùng xem việc và mở hồ sơ từ ứng dụng nguồn sau khi quyền được kiểm lại. Dòng thời gian dùng ID tương quan để nối sự kiện qua các hệ. Khi mất quyền đọc nguồn, bỏ mục liên quan khỏi kết quả. Nếu nguồn tạm mất kết nối, giao diện hiển thị trạng thái của nguồn.
5. Người vận hành có quyền xem kết quả giao sự kiện theo đích và thử lại đúng dấu vết lỗi. Lượt gửi lại giữ event ID. Bên nhận khử trùng lặp kể cả khi kết nối bị mất sau khi đã ghi.

## Phân phối nhiều phiên bản ứng dụng

Marketplace hiện kiểm phiên bản, chữ ký, digest, phụ thuộc, consent và quyền thuê bao khi xem trước. Mục tiêu tiếp theo là runtime chọn phiên bản đã cài của đúng tenant. Một thao tác dùng chung một snapshot gồm tenant, app, version, digest, phụ thuộc và phiên bản metadata. Snapshot đi xuyên qua điều hướng, REST/MCP, Link, schema custom, plugin, báo cáo và giao dịch ghi.

1. Chuẩn bị gói đã ký và giữ artifact của chuỗi phiên bản cần thiết. Lần xem trước ghi version/digest nguồn và đích, các phụ thuộc, fixtures, patches, thay đổi schema và số bản ghi bị chạm.
2. Khôi phục bản sao staging và chạy lại đúng snapshot. Patch có ID duy nhất và có thể chạy lại. Fixture dùng khóa nghiệp vụ ổn định. Phát hiện patch chạy nửa chừng trước khi tiếp nhận việc mới.
3. Khi áp dụng cho từng tenant, giao dịch khóa phiên bản hiện hành và đối chiếu kế hoạch đã duyệt. Công việc đang dùng phiên bản cũ hoàn tất ở cùng snapshot hoặc trả về xung đột. Chỉ đổi con trỏ version sau khi schema, dữ liệu, RBAC và plugin đủ điều kiện.
4. Quay lui dùng ảnh chạy và bản sao cơ sở dữ liệu hoặc tệp tương ứng. Kiểm khả năng mở hồ sơ cũ, đọc tệp đúng hash, chạy báo cáo và xử lý sự kiện trong hàng đợi trước khi nhận lại lưu lượng.

## Nghiệm thu trước khi bật

| Ca | Kết quả cần ghi lại |
| --- | --- |
| Danh tính thật và quyền | Người có quyền dự án mở ERP và gắn phiếu. GIS từ chối tài khoản thiếu quyền dự án. Sau khi thu hồi quyền, kiểm URL cũ và phiên SSE đang mở. |
| Hai tenant và dữ liệu lỗi | Dự án ngoài ánh xạ, hồ sơ khác tenant, ID không hợp lệ và revision quá cũ có kết quả rõ ràng. ERP giữ phiếu ở đúng trạng thái. |
| Lặp và đến sai thứ tự | Mất phản hồi sau khi ghi, retry, replay và restore giữ một kết quả ở đích. Sự kiện phiên bản cũ không ghi đè kết quả mới. |
| Hai phiên bản app | Tenant A đọc và ghi bằng phiên bản đã duyệt của A trong khi tenant B dùng phiên bản mới. Metadata, Link, plugin và backup dùng đúng version/digest. |
| Nâng cấp và khôi phục | So trước và sau về số lượng, giá tiền, phân quyền, hash tệp và kết quả báo cáo. Chạy lại cùng patch, kiểm quay lui và đối chiếu thay đổi chưa đồng bộ. |

Ghi commit, digest ảnh, tenant thử, bộ dữ liệu đã ẩn danh và URL lần chạy. Đối chiếu các ca đã chạy trên GitHub trong [tài liệu pilot](ecosystem-integration.md).
