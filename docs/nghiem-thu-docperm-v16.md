# Nhập quyền DocPerm vào OpenViet Framework

> Mốc tiếp theo đã mở rộng vai trò, che dữ liệu, quyền trên trường bảng, Single và nâng cấp. Xem [kiểm chứng mở rộng v16](nghiem-thu-mo-rong-v16.md).

Ngày 13/12/2026 · Nhánh cục bộ `codex/framework-frappe-parity-20261213` · Tiếp nối `b189ebe`.

Đợt này xử lý phần chuyển quyền còn thiếu trong báo cáo nghiệm thu v16. OpenViet có thể nhập **một tập con DocPerm được quản trị viên rà soát** cùng với DocType. Phạm vi dựa trên cách [Frappe phân nhóm trường theo cấp quyền](https://docs.frappe.io/erpnext/role-based-permissions), dùng Frappe v16 làm mốc chức năng. Hệ thống tiếp tục dùng quy tắc Cedar, phân quyền bản ghi, vai trò và tenant của OpenViet.

## Thao tác trong Studio

1. Mở DocType Builder, chọn **Import Frappe JSON**. Dán định nghĩa DocType kèm danh sách `permissions` và bản đồ `openviet_role_map` do quản trị viên duyệt. Gói bằng chứng có mẫu `SurveyReview.json`.
2. Chọn **Kiểm tra / Dry run**. Đọc bảng quyền, cảnh báo và xung đột. Sửa JSON sẽ hủy kết quả xem trước. Soát quyền ở cả ba vai trò, kể cả vai trò không có trong hệ thống nguồn.
3. Chọn **Áp dụng schema** khi phù hợp. Máy chủ tính lại quy tắc từ dữ liệu đầu vào. Chỉ quản trị viên được ghi. Một lần áp dụng ghi metadata, lịch sử phiên bản, ba quy tắc quyền và ba sự kiện kiểm toán trong cùng giao dịch PostgreSQL.
4. Kiểm tra danh sách người dùng và vai trò hiện có trước khi nhập dữ liệu. Ánh xạ áp dụng cho mọi người dùng đã có vai trò đích trong tenant. Không có bước tự tạo hoặc gán vai trò cho người dùng.

## Ví dụ Survey Review

| Vai trò nguồn | Vai trò OpenViet | Quyền sau khi nhập |
|---|---|---|
| Inspector | editor | Đọc, tạo, sửa, in trong phạm vi bản do mình tạo. Đọc được private_note nhưng không được sửa trường đó |
| Reader | viewer | Đọc các bản trong phạm vi truy cập, không thấy private_note và không được in |
| Không có ánh xạ | approver | Từ chối rõ ràng để tránh dùng quyền mặc định |
| Quản trị viên | admin | Giữ quyền quản trị sẵn có của OpenViet. Không phải đích được phép trong bản đồ nhập |

Mẫu dùng API `POST /api/import/frappe` để xem trước, trả thêm `permission_plan`. Gọi cùng đường dẫn với `?apply=true` để áp dụng. Máy chủ trả 403 nếu người dùng không có quyền và 422 khi cấu hình xung đột. Dữ liệu cũ không cung cấp bản đồ vẫn đi theo chế độ chỉ nhập metadata, có cảnh báo khi gặp danh sách quyền và chặn trường cần bảo vệ.

## Phạm vi và giới hạn

- Hỗ trợ mức 0 cho quyền bản ghi và thao tác, mức 1–9 cho đọc và ghi trường đơn giản. Ba vai trò đích được phép là viewer, editor và approver, ánh xạ một đối một. Quyền vượt khả năng của vai trò đích hoặc thiếu vai trò sẽ chặn nhập. Không tự mở quyền sao chép, chia sẻ hay sửa đổi sau hủy.
- Nếu nhập kèm workflow, ánh xạ vai trò trong workflow và DocPerm phải khớp. Thiếu quyền đưa phiếu tới trạng thái đích sẽ chặn áp dụng. Khi chạy, máy chủ kiểm tra lại điều kiện chủ sở hữu, người lập, trạng thái và quyền hiện hành.
- Trường mức cao chỉ hỗ trợ Data, Small Text, Int, Float, Currency, Percent và Date không bắt buộc, không có mặc định, không unique, không làm tiêu đề. Tiếp tục chặn mask, Password và cấu hình có thể làm lộ dữ liệu. Chưa hỗ trợ che một phần giá trị, chuyển quyền bảng con hoặc Single, ánh xạ vai trò tùy chỉnh hay nhập mọi quyền Frappe. Không chạy Python, JavaScript hoặc Jinja của ứng dụng nguồn.
- Quản trị viên có thể đổi quy tắc sau khi nhập. Xóa quy tắc có thể làm quyền mặc định có hiệu lực trở lại. Cần đối chiếu cả người có nhiều vai trò, chia sẻ và quy tắc dữ liệu riêng của tổ chức trước khi đưa vào sử dụng.
- Chưa kiểm chứng tải dài hạn, môi trường production, so sánh tốc độ trực tiếp với máy chủ Frappe hoặc chuyển đổi trọn gói một ứng dụng Frappe. Các phép đo trước đây thuộc đợt trước. Không suy rộng thành tương đương toàn bộ Frappe v16.

## Kiểm chứng cục bộ

Thử trên Windows, PostgreSQL 18.7 chạy ở loopback và các tenant dùng một lần. Máy chủ sử dụng tài khoản ovf_app không có SUPERUSER hay BYPASSRLS. Chỉ dùng dữ liệu tổng hợp. Thử qua trình duyệt với Web dùng Workbench chung và API thật. Dịch vụ ERP và GIS ngoài biên Framework dùng bộ mô phỏng của kho.

| Kiểm tra | Kết quả | Bằng chứng |
|---|---|---|
| Rust | 112 ca gồm các thư viện workspace, nhập quyền và xóa, phục hồi bản nháp. Nhập quyền được kiểm tra cả bộ nhớ và PostgreSQL | rust.log |
| API và Workbench trước kiểm tra chéo hai bản đồ | 10 ca Chromium theo luồng. Đợt Chromium toàn kho có 71 ca đạt. Ca đo hiệu năng yêu cầu fixture riêng, không chạy lại trong đợt này | studio.log, chromium.log |
| Sau kiểm tra chéo workflow và DocPerm | 10 ca liên quan chạy lại trên binary mới. Chặn bản đồ lệch vai trò và cấu hình thiếu quyền duyệt. Người tạo có thêm vai trò duyệt vẫn không được tự duyệt | combined.log |
| Tính nguyên tử | Cố tình đặt ràng buộc trên bảng lịch sử trong một DB thử riêng. Lỗi ghi ở cuối giao dịch trả 500 như dự kiến. Sau lỗi không có schema, lịch sử, quy tắc hay audit lưu dở. Gỡ ràng buộc và thử lại trả 201 với lần lượt 1, 1, 3 và 3 dòng | rollback3.log |
| Đối chiếu mẫu SurveyReview | Bản xem trước và quyền lưu thực tế trùng khớp ở cả ba vai trò, gồm quyền bản ghi, trường và thao tác | SurveyReview.json, preview.json, compare.log |
| Hồi quy app và thư | Kho dụng cụ qua 8 nhóm, gồm nâng cấp 101 bản, báo cáo, in và phân quyền. SMTP qua hai tình huống chứng chỉ trên máy nhận cục bộ | toolroom3.log, smtp3.log |
| TypeScript, Web, ERP | Typecheck, build Web và build chế độ ERP đều qua. Vite cảnh báo chunk lớn. Không sửa kho ERP | type3.log, web3.log, erp3.log |

Ca nhập có quyền kiểm tra trường hợp người dùng thường gọi apply, nguồn thiếu ánh xạ, cố gán admin, lặp cấp quyền, yêu cầu quyền không hỗ trợ, trường mask kèm mặc định, in không được phép và ghi vào trường chỉ đọc. Bản xem trước không ghi metadata hoặc quyền. Ca thiết kế trong Studio còn xác nhận sửa nội dung JSON buộc xem trước lại.

### Lệnh kiểm chứng

Chuẩn bị DB thử và fixture theo báo cáo metadata gốc, sau đó chạy trong checkout.

```powershell
cargo build --workspace --offline --locked
cargo test --workspace --offline --locked --lib --test frappe_permissions --test draft_deletion --no-fail-fast -- --include-ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm --filter @openviet-framework/web build
corepack pnpm --filter @openviet-framework/web build:erp
playwright test --config e2e/playwright.config.mjs --browser chromium --retries=0
playwright test --config e2e/playwright.config.mjs --browser chromium --retries=0 frappe-permissions metadata-workflow metadata-parity frappe-survey-migration schema-restore form-layout operation-permissions record-access
```

Tham khảo SPEC 018 trong mã nguồn để xem hợp đồng JSON. Không cộng dồn số ca trùng giữa các lượt chạy. Đợt này không chạy lại mọi tệp tích hợp Rust, Firefox hoặc đo hiệu năng. Chỉ thay đổi Framework cục bộ, chưa push, merge hay triển khai.
