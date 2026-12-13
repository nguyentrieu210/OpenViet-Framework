# OpenViet Framework · vai trò, dữ liệu nhạy cảm và nâng cấp đang hoạt động

Ngày 13/12/2026 · Nhánh cục bộ `codex/framework-frappe-parity-20261213` · Tiếp nối mốc `864f40f`, gốc `406d0a06`. Chỉ sửa Framework. Không push, merge hoặc triển khai lên máy chủ ngoài.

**Kết luận.** Đã mở rộng tập con tương thích cho app nghiệp vụ dựa trên metadata và kiểm chứng bằng hai tiến trình API trên PostgreSQL. Chưa chứng minh tương đương toàn bộ Frappe v16. Đây là đối chiếu chức năng theo tài liệu trực tuyến, không khóa bản vá. Xem [DocType](https://docs.frappe.io/framework/user/en/basics/doctypes), [phân cấp quyền](https://docs.frappe.io/erpnext/role-based-permissions), [che dữ liệu](https://docs.frappe.io/framework/data-masking) và [migration](https://docs.frappe.io/framework/user/en/database-migrations).

## Phạm vi có thể dùng

| Khoảng trống trước đây | Đã triển khai và kiểm tra | Giới hạn |
|---|---|---|
| Vai trò tùy chỉnh | openviet_role_profiles ánh xạ tên vai trò đích sang một năng lực gốc. Xác minh trạng thái và phiên bản trong tenant. Thủ kho có thể ghi, người chỉ mang quyền editor không được ghi | Tối đa 32 vai trò tùy chỉnh, mỗi vai trò có đúng một năng lực. Không tự tạo người dùng hay gán quyền admin |
| Che một phần dữ liệu | Trường refcode bị loại khỏi dữ liệu nghiệp vụ của người dùng thường. API chỉ trả phần đuôi cho vai trò được duyệt. Workbench hiển thị ••••789, chuỗi quá ngắn chỉ hiện •••• | Chỉ trường Data tùy chọn ở cấp 0, đuôi 1–4 ký tự, không có giá trị mặc định, không unique và không làm tiêu đề. Không thay thế mã hóa. Không hỗ trợ mọi mẫu che của hệ thống nguồn |
| Bảng con và Single | Quyền cấp 1 trên trường Table che cả bảng với thủ kho. Người xem đọc được chi tiết. Ghi phiếu cha giữ nguyên chi tiết ẩn. Single chỉ nhận một bản, tạo trùng trả 409 | Chưa tách quyền cho từng cột hoặc từng dòng bên trong cùng một bảng con. Dùng chính sách trên trường Table của phiếu cha |
| Logic nghiệp vụ | openviet_logic nhận công thức và quy tắc có kiểu. Số lượng 3 × 12,25 cho 36,75, sửa lên 4 cho 49. Từ chối số lượng 0, mã thực thi và điều kiện tham chiếu trường được bảo vệ | Phải chuyển đổi và rà soát thủ công. Không thực thi Python, JavaScript, Jinja hay SQL tùy ý. Hỗ trợ cộng, trừ, nhân, từ chối và chọn chuỗi đánh số theo điều kiện |
| Nâng cấp trong lúc ghi | Phiếu v1 có thể được ứng dụng v2 cập nhật trực tiếp hoặc chuyển theo lô. Đã thử đồng thời hai máy chủ nạp hai bản app và từ chối máy ghi cũ | Cần thay đổi tương thích, app nội bộ đã cài, mọi tiến trình dùng bản Framework mới. Không tự chuyển tuyến. Không có giao dịch bao trùm mọi lô và việc đăng ký phiên bản. Không chuyển chứng từ đã duyệt |

## Dùng mẫu SupplyCheck

1. Trong tenant thử, tạo vai trò warehouse_clerk có duy nhất năng lực editor và gán cho người dùng thử. Tạo bảng con bằng cách nhập SupplyDetail.json trước. Sau đó mở Studio, chọn DocType Builder và Import Frappe JSON, nhập SupplyCheck.json.
2. Xem trước quy tắc, đối chiếu từng vai trò rồi áp dụng bằng tài khoản quản trị. Mẫu cấp quyền đọc và sửa phiếu của mình cho thủ kho, cấp quyền đọc gồm chi tiết bảng con cho viewer. Cả hai đều không được xem mã gốc. Quản trị viên nhập mã đối chiếu và bảng chi tiết.
3. Mở phiếu bằng tài khoản thủ kho. Phần đuôi chỉ hiển thị nếu máy chủ xác nhận được quyền hiện hành, chủ sở hữu và phiên bản. GET /api/docs/custom/SupplyCheck/{id}/masked-values trả phiên bản và giá trị hiển thị riêng. Không dùng chuỗi đã che để ghi đè dữ liệu.
4. Khi chỉnh chính sách sau nhập, giữ trường nhạy cảm trong hidden_fields của mọi vai trò cần bảo vệ. Gỡ quy tắc có thể làm quyền mặc định có hiệu lực trở lại. Kiểm tra người có nhiều vai trò. Việc cho phép xem phần đuôi không tự cấp quyền đọc toàn bộ.

Các khóa mới là phần mở rộng của OpenViet. Metadata JSON cũ không cần khai báo mask_preview. Mã Rust bên ngoài khởi tạo Field bằng struct literal phải thêm mask_preview với giá trị None. Các ứng dụng triển khai DocumentStore riêng cần đối chiếu chữ ký phương thức nhập kèm quyền. Chưa kiểm tra biên dịch mọi app Rust bên ngoài.

## Nâng cấp Kho dụng cụ

Giới hạn ghi là tùy chọn. Khi đã cài v1, gửi cấu hình `{"app_id":"toolroom","settings":{"ovf_write_floor":{"Request":2}}}` đến POST /api/admin/apps trên máy v2. Giữ cả cấu hình cũ nếu có. Không thể gỡ hoặc hạ giới hạn này bằng lần cài sau. Chỉ kích hoạt sau khi đã kiểm tra khả năng tương thích và sẵn sàng chuyển lưu lượng ghi sang v2.

Kịch bản chạy hai tiến trình thật trên cùng cluster cục bộ, mỗi tiến trình nạp phiên bản module riêng. Cài lùi, tạo mới và sửa từ v1 đều bị chặn. Khi xử lý 103 bản v1, người dùng sửa một bản lên v2. Tác vụ thử lại một lần và chuyển 102 bản còn lại. Trong lúc quét có tạo và xóa phiếu. Khôi phục phiếu đã xóa giữ đúng số lượng 77. Chạy lại chuyển 0 bản. Tenant thử khác mô phỏng mất phản hồi sau 100 bản đã commit. Chạy tiếp chuyển 1 bản cuối, lần tiếp theo chuyển 0.

Kịch bản dùng con trỏ ID tăng dần, giới hạn điểm cuối lúc bắt đầu và kiểm tra lại sau khi hoàn thành. Mỗi lô tối đa 100 bản. Tối đa ba lần thử lại khi có 404 hoặc 409. Phải rà soát phiếu ở trạng thái không hỗ trợ trước khi chuyển. Không có bảo đảm đối với tiến trình chưa có cơ chế kiểm tra, thao tác SQL trực tiếp, thay đổi phá vỡ tương thích, tác vụ nền cũ hoặc app Marketplace.

## Hiệu năng

Mỗi cặp là p50 / p95 tính bằng mili giây theo thứ hạng gần nhất. Bản gốc 406d0a06 và lượt đo mới chạy khác thời điểm trên cùng máy, cùng ảnh 1.024 demo.Task, phiên bản PostgreSQL 18.7 và bản dựng Rust dev. Web dùng Chromium 159.0.8154.6. Tắt worker khi đo. Mốc mới đo sau khi thêm kiểm tra giới hạn ghi, trước bản sửa riêng cho xem trước nhập CSV. Lệnh đo không gọi đường dẫn xem trước CSV.

| Thao tác HTTP, 60 mẫu | Gốc | Mới | Lệnh SQL mỗi lần |
|---|---:|---:|---:|
| Trang 25 bản | 15,881 / 22,953 | 15,894 / 21,058 | 33 → 25 |
| Lọc priority ≥ 4 | 15,894 / 22,064 | 15,900 / 23,170 | 33 → 25 |
| Đọc phiếu | 15,620 / 16,599 | 15,895 / 16,489 | 32 → 24 |
| Lưu | 15,781 / 17,619 | 15,833 / 17,806 | 41 → 34 |

Giao dịch lưu trong app native thêm một lượt kiểm tra cấu hình cài đặt so với 33 lệnh ở mốc trước. So với gốc, giảm 7 lệnh khi lưu và 8 ở mỗi thao tác đọc. p95 lọc HTTP tăng 1,106 ms, p95 lưu tăng 0,187 ms. Không kết luận giảm độ trễ HTTP đồng đều. Số lệnh gồm lệnh điều khiển giao dịch ghi nhận qua pg_stat_statements.

| Workbench, 30 mẫu | Gốc | Mới |
|---|---:|---:|
| Danh sách | 101,841 / 123,276 | 101,350 / 109,073 |
| Tìm kiếm | 433,523 / 435,041 | 249,466 / 266,680 |
| Mở form | 82,882 / 98,887 | 83,058 / 84,226 |
| Lưu | 93,356 / 124,476 | 92,069 / 123,974 |

Tìm kiếm Workbench giảm 42,5% ở p50 so với gốc. Lượt đọc danh sách ẩn khi lưu giảm từ 60 xuống 0. Form có cấu hình che sẽ yêu cầu thêm phần hiển thị từ máy chủ. Dữ liệu đo demo.Task không dùng trường che. Dùng `node verify.mjs` trong thư mục bằng chứng để tính lại các phân vị từ 720 số đo và kiểm tra số lệnh SQL. Chưa so trực tiếp với một máy chủ Frappe, chưa đo tải kéo dài hoặc tốc độ sau triển khai thật.

## Kết quả kiểm tra

| Phép thử | Kết quả cuối | Bằng chứng |
|---|---|---|
| Rust | 116 ca đạt gồm thư viện workspace, bảo vệ máy ghi, DocPerm, xóa và phục hồi bản nháp, nhập bảng tính. Có PostgreSQL và bộ nhớ | rust.log, fixed4.log |
| Chromium | 73 ca chức năng đạt. Ca hiệu năng tách riêng đã qua | chromium.log, ui-v4.log |
| Firefox | 16 ca liên quan qua, có cập nhật CSV, vai trò tùy chỉnh, bảng con, công thức, Single và che dữ liệu | firefox.log |
| Vai trò | Vô hiệu hóa vai trò sau xem trước. Khi áp dụng nhận 422 và không ghi quyền. Kích hoạt lại rồi áp dụng lưu đủ 4 quy tắc | role-check.log, SupplyCheck-preview.json |
| App riêng | 10 nhóm đạt, gồm 2 máy chủ, 2 luồng nâng cấp, quyền, workflow, tệp và PDF tiếng Việt, xuất CSV, báo cáo nền | onlinefixed4.log |
| Frontend dùng chung | Typecheck Workbench và Web, build Web và ERP đều qua. Vite còn cảnh báo chunk lớn hơn 500 kB | type4.log, web4.log, erp4.log |

Lượt đầu phát hiện lỗi hồi quy khi xem trước cập nhật CSV trên cả hai trình duyệt. PostgreSQL từ chối SELECT FOR SHARE trong giao dịch chỉ đọc. Bản sửa dùng ảnh chụp REPEATABLE READ khi xem trước, sau đó khóa và kiểm tra lại giới hạn khi ghi thật. Không nới quyền, không tắt kiểm tra phiên bản.

### Tái lập trên dữ liệu tổng hợp

Dùng tài khoản PostgreSQL không có SUPERUSER hay BYPASSRLS, DB riêng trên 127.0.0.1 đã migrate, khóa thử, thư mục blob riêng và các fixture Playwright trong bộ nghiệm thu trước. Bài thử ứng dụng cần OVF_DISPOSABLE_DB=yes, OVF_API_PROXY trỏ cổng loopback riêng, OVF_VERIFY_PDF=yes và pdftotext trên PATH. Chạy từ gốc Framework.

```powershell
cargo build --workspace --offline --locked
cargo test --workspace --offline --locked --lib --test frappe_permissions --test draft_deletion --test writer_floor --test spreadsheet_update --no-fail-fast -- --include-ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm --filter @openviet-framework/web build
corepack pnpm --filter @openviet-framework/web build:erp
node examples/toolroom/acceptance.mjs target/debug/ovf-cli.exe target/debug/ovf-server.exe ..
playwright test --config e2e/playwright.config.mjs --browser chromium --retries=0
playwright test --config e2e/playwright.config.mjs --browser firefox --retries=0 frappe-extended frappe-permissions metadata-parity metadata-workflow schema-restore form-layout frappe-survey-migration operation-permissions record-access spreadsheet-update role-workspaces workbench-shell
```

Không cộng lại các lần chạy trùng. Chưa chạy mọi tệp tích hợp Rust trong đợt này. Không có kết nối production hoặc dữ liệu khách hàng. Build ERP trong phạm vi giao diện chung. IdP và các ứng dụng ngoài vẫn dùng fixture cục bộ. Chưa thử vận hành cụm nhiều máy vật lý hoặc tự động chuyển lưu lượng khi xảy ra sự cố. Xem SPEC 004, SPEC 018 và README trong examples/toolroom để biết hợp đồng và trình tự thao tác.
