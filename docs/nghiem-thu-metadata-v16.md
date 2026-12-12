# OpenViet Framework · kiểm chứng bổ sung theo Frappe v16

> Cập nhật sau mốc b189ebe — [Nhập quyền DocPerm cùng DocType và đối chiếu workflow](nghiem-thu-docperm-v16.md). Những giới hạn dưới đây ghi nhận trạng thái tại mốc cũ.

Ngày 13/12/2026 · Nhánh cục bộ `codex/framework-frappe-parity-20261213`. Tiếp nối mốc `4ecbb66` từ main `406d0a06`. Các kết quả sau cập nhật phạm vi của `docs/nghiem-thu-metadata.md`. Thử trên Windows, PostgreSQL 18.7 UTF8, chế độ phát triển, DB và khóa riêng, không có dữ liệu nghiệp vụ thật.

**Kết luận** — Phục hồi bản nháp, chuyển một phần workflow, bảo toàn độ chính xác, nâng cấp dữ liệu theo lô, gửi thư SMTP qua TLS và kiểm tra nhiều người dùng đã có bằng chứng cục bộ. Chưa đủ cơ sở xác nhận tương đương toàn bộ Frappe v16, tương thích gói ứng dụng Frappe hoặc sẵn sàng cho production.

## Thay đổi so với mốc trước

| Khoảng trống | Hành vi đã kiểm tra | Giới hạn |
|---|---|---|
| Chỉ xóa được bản nháp | Thùng rác trong Workbench, API và SDK, phân trang 25 bản. Khôi phục đúng ID, giữ dữ liệu, tăng phiên bản, tái lập mã duy nhất. Thử hai yêu cầu phục hồi đồng thời, chỉ một yêu cầu thành công và có một sự kiện | Người khôi phục phải là quản trị viên có quyền đọc và cập nhật phiếu. Không khôi phục xuyên phiên bản schema. Chưa hỗ trợ xóa dây chuyền hay xóa bản thuộc app ký số |
| Nhập số thập phân | Currency, Float, Percent giữ precision nguyên 0–18. Kiểm tra giá trị 1,2345 được nhận và 1,23456 bị từ chối khi scale là 4 | Mặc định 2 khi trống. Phải rà soát đơn vị, quy tắc làm tròn và giá trị mặc định của hệ thống nguồn |
| Nguy cơ mất bảo vệ trường | Chặn áp dụng khi có permlevel khác 0, mask bật, cờ bảo vệ không hợp lệ hoặc unique không thể giữ. Không đưa trường được bảo vệ và giá trị mặc định vào metadata đề xuất | Người quản trị cần ánh xạ lại chính sách trường. Chưa tự dịch DocPerm hoặc hiển thị một phần giá trị như tính năng che dữ liệu thử nghiệm của Frappe |
| Quy trình từ hệ thống nguồn | Phần mở rộng openviet_workflow nhận trạng thái, chuyển tiếp và ánh xạ vai trò đã duyệt. Phiếu chuyển từ Draft qua In Review đến Approved. Người tạo không tự duyệt được dù có vai trò duyệt. Chặn thiếu ánh xạ, trạng thái không tới được, điều kiện và biểu thức cập nhật | Không thực thi mã hoặc nhập nguyên tệp Workflow bất kỳ. Không tự cấp vai trò, quyền chỉnh sửa từng bước hoặc cấu hình thông báo |
| Nâng cấp app | Giao dịch cho 1–100 bản nháp trên một DocType, kiểm tra schema nguồn, đích và phiên bản từng bản. Lỗi unique ở dòng thứ hai hoàn tác cả lô. Ghi chen sau lúc lập kế hoạch không bị ghi đè. Với 101 bản ở tenant thứ hai, mất phản hồi sau lần ghi 100 bản, chạy lại chuyển 1 rồi 0 bản | Mỗi lô có giao dịch riêng. Dùng thay đổi tương thích khi toàn bộ máy chủ ghi đã nạp bản mới. Đăng ký phiên bản app vẫn là bước riêng. Không hoàn tác toàn bộ đợt triển khai, không sửa chứng từ đã duyệt |
| Thư và tệp | Hàng đợi thật từ API đến máy nhận TLS cục bộ. Chứng chỉ chưa được tin cậy bị từ chối. Sau khi thêm CA thử nghiệm, thư đến địa chỉ hiện hành, không lặp khi chạy lại. rclone v1.75.2 đọc ghi tệp thành công trên backend local | Chưa chứng minh giao thư đến hộp thư ngoài, OAuth hay kho đám mây thật. Không có kết nối tới hạ tầng khách hàng |
| In và báo cáo | pdftotext trích được “Phiếu mượn” và “Búa”. Mẫu A5 do admin công bố. Người duyệt thấy ghi chú trong PDF 873.685 byte. Bản của người lập 873.511 byte ẩn cả nhãn lẫn giá trị và giữ đúng số lượng 4. Từ chối in phiên bản cũ với 409. App mẫu có ba nháp tổng 13 và một phiếu hủy tổng 4. Tác vụ nền hoàn thành | Chưa nghiệm thu bố cục mọi mẫu, máy in vật lý hoặc mẫu Jinja |
| Tương thích OpenViet | Typecheck, build Web, build ERP. Thử gói ký cục bộ, quy trình cài đặt dịch vụ, sự kiện ERP, lưu trữ và chuyển tệp GIS trong môi trường mô phỏng | Chỉ sửa Framework. Các biên Docker, IdP, dịch vụ và GIS bên ngoài dùng dữ liệu thử hoặc mô phỏng. Chưa chạy máy chủ nghiệp vụ ERP riêng. Vite vẫn báo chunk lớn hơn 500 kB |

Tham chiếu Frappe Framework v16 theo hành vi, không khóa bản vá. Mốc chức năng dựa trên tài liệu trực tuyến [DocType](https://docs.frappe.io/framework/user/en/basics/doctypes), [Document API](https://docs.frappe.io/framework/user/en/api/document), [che dữ liệu](https://docs.frappe.io/framework/data-masking), [migration](https://docs.frappe.io/framework/user/en/database-migrations), cùng ví dụ ERPNext về [quy trình](https://docs.frappe.io/erpnext/workflows) và [độ chính xác](https://docs.frappe.io/erpnext/set-precision). Frappe không cam kết đảo ngược mọi thay đổi schema. Trong OpenViet, hoàn tác lô dữ liệu và khôi phục phiên bản schema là hai thao tác riêng.

## Cách dùng

1. Áp dụng migration 0029 sau 0028 bằng `ovf-cli migrate` trên DB thử trước khi chạy máy chủ mới. Trong Workbench, mở DocType, chọn **Thùng rác**, đối chiếu ID và thời điểm xóa, chọn **Khôi phục bản nháp**. API dùng `GET /api/docs/{app}/{doctype}/trash` và `POST /api/docs/{app}/{doctype}/{id}/restore` với expected_version của bản đã xóa. Khi mã trùng, bản cũ vẫn nằm trong thùng rác.
2. Xem mẫu chuyển workflow ở `e2e/metadata-workflow.spec.mjs`. Gửi JSON tới `POST /api/import/frappe` trước. Chỉ áp dụng với `?apply=true` sau khi kiểm tra danh sách xung đột, vai trò, quyền trường, và trạng thái. Hợp đồng ở SPEC 018. Không có trình chạy Python, JavaScript phía máy chủ của Frappe, Bench hay phục hồi trực tiếp bản sao CSDL Frappe.
3. Chạy mẫu theo `examples/toolroom/README.md`. Client mới có trash, restoreDraft và migrateDrafts. Ví dụ nâng cấp dùng `POST /api/docs/{app}/{doctype}/migrate-drafts`. Không nhận SQL hay script. Sử dụng tài khoản quản trị nhìn thấy toàn bộ tập đích. Mặc định dừng nếu vượt 100 nháp. Với nhiều lô, gọi `migrateV2Staged`, giữ ổn định tập bản ghi trong lúc quét, xử lý lỗi và thử lại trước khi đăng ký phiên bản mới. Nếu có sự cố, các lô đã ghi vẫn giữ nguyên.
4. Dùng `scripts/metadata-smtp.mjs` với hai đối số là đường dẫn CLI và server. Cần OpenSSL, DATABASE_URL trỏ DB loopback đã migrate, OVF_DISPOSABLE_DB=yes, OVF_API_PROXY trỏ cổng loopback trống. Script tạo chứng chỉ tạm rồi dọn sau thử nghiệm. OVF_SMTP_CA_FILE chỉ bổ sung CA cho kết nối SMTP của tiến trình máy chủ.

## Đo lại với mã bổ sung

Mốc gốc là 406d0a06. Mốc đo lại dùng máy chủ sau 05c5aea và bản Web đã build, trước khi bổ sung ví dụ SDK nhiều lô độc lập. Hai lượt dùng cùng máy Windows x64, Rust dev, Node 24.20.0, PostgreSQL 18.7 UTF8 locale C và cùng ảnh 1.024 bản ghi demo.Task. Mỗi phép đo dùng DB phục hồi riêng và tắt worker. Đây là so sánh nội bộ giữa hai lượt chạy khác thời điểm. Không chạy Bench hay máy chủ Frappe để đo đối đầu. Mỗi cặp thời gian bên dưới là p50 / p95 theo mili giây.

| HTTP, 8 lần làm nóng rồi 60 mẫu | Gốc | Đo lại | Lệnh SQL/lần gốc → đo lại |
|---|---:|---:|---:|
| Danh sách 25 dòng | 15,881 / 22,953 | 15,907 / 23,121 | 33 → 25 |
| Lọc priority ≥ 4 | 15,894 / 22,064 | 15,905 / 19,122 | 33 → 25 |
| GET phiếu | 15,620 / 16,599 | 15,847 / 16,599 | 32 → 24 |
| PATCH lưu | 15,781 / 17,619 | 15,641 / 17,050 | 41 → 33 |

Giữ mức giảm 8 lệnh trên từng thao tác, tính chênh lệch pg_stat_statements của ovf_app. p95 danh sách tăng 0,168 ms, p50 GET tăng 0,227 ms. Kết quả p95 của lọc giữa các đợt dao động. Chưa có đủ lượt lặp để kết luận về mức tăng tốc HTTP.

| Workbench Chromium, 4 lần làm nóng rồi 30 mẫu | Gốc | Đo lại |
|---|---:|---:|
| Mở danh sách | 101,841 / 123,276 | 101,573 / 118,458 |
| Lọc bằng ô tìm kiếm | 433,523 / 435,041 | 249,043 / 250,928 |
| Mở form từ dòng đã tải | 82,882 / 98,887 | 83,176 / 84,300 |
| Lưu và hiển thị kết quả | 93,356 / 124,476 | 92,016 / 108,949 |

Đo từ thao tác Playwright đến khi đạt điều kiện hiển thị và qua hai khung hình. Tìm kiếm giảm 42,6% ở p50, chủ yếu nhờ giảm thời gian chờ gõ. GET danh sách ẩn trong 30 lượt lưu giảm từ 60 xuống 0. Form mở từ dữ liệu sẵn có nên khác đường đo GET trực tiếp.

### Tải đồng thời trên bản mới

| HTTP | 1 người p50 / p95 | 8 người p50 / p95 | Tổng yêu cầu/giây 1 → 8 |
|---|---:|---:|---:|
| Danh sách | 15,982 / 23,050 | 17,366 / 23,687 | 63,66 → 434,35 |
| Lọc | 15,847 / 18,071 | 17,891 / 24,896 | 64,46 → 416,04 |
| GET phiếu | 15,559 / 16,334 | 11,570 / 16,416 | 71,85 → 655,45 |
| Lưu các phiếu khác nhau | 15,837 / 18,870 | 16,534 / 21,049 | 63,04 → 461,21 |

Mỗi người có token admin riêng cùng tenant. Mỗi thao tác làm nóng 4 lần rồi thu 40 mẫu/người. Tám người cho 320 mẫu mỗi thao tác. p95 tăng nhiều nhất khi lọc, thêm 6,825 ms. Mức dùng SQL không đổi. Ở phép thử riêng khi 8 người ghi **cùng phiếu phiên bản 1**, một yêu cầu thành công, 7 yêu cầu nhận 409, đọc lại đúng phiên bản 2. Phép đo ngắn ở loopback với dữ liệu nhỏ không dự báo tải duy trì hay năng lực production.

Để tái lập, dùng quy trình tạo ảnh trong báo cáo gốc và phục hồi mỗi lượt vào DB riêng. Bật pg_stat_statements, áp dụng migration, đặt PGHOST=127.0.0.1, PGDATABASE đúng DB API đang dùng, OVF_DISPOSABLE_DB=yes, OVF_API_PROXY trỏ cổng loopback của máy chủ thử nghiệm. Tắt worker và đặt OVF_RATE_LIMIT_PER_MIN=2000 cho phép thử đồng thời. Chạy `node scripts/metadata-concurrency.mjs target/debug/ovf-cli.exe 1`, thay 1 bằng 8 sau khi khôi phục lại ảnh. Giữ cùng khóa HS256 thử cho CLI và server. Số đo thô trong before2.json, ui-main.json, api-rerun.json, ui-rerun.json, clients-1.json và clients-8.json. Sau khi giải nén gói bằng chứng, chạy `node verify.mjs` trong thư mục đó để tính lại 48 phân vị từ 2.160 số đo, đối chiếu số lệnh SQL, lượt đọc danh sách ẩn, phiên bản trình duyệt, ID bản ghi và kết quả xung đột.

## Bằng chứng và phạm vi

| Phép thử | Kết quả | Tệp trong gói bằng chứng |
|---|---|---|
| Rust toàn workspace, bao gồm ca thường bỏ qua | 193 ca thành công, 27 ca có postgres trong tên. Đã thử phục hồi nguyên tử kho 50.001 dòng trên 64 MiB, tổng hợp và CSV 100.001 dòng, rclone local | rust-workspace.log |
| TypeScript, Web và chế độ ERP dùng chung | Hai lượt tsc --noEmit trong typecheck và hai lượt build hoàn tất | next-types.log, next-web.log, next-erp.log |
| Playwright Chromium | 70 ca chức năng qua. Ca đo hiệu năng cần fixture riêng đã chạy đạt trong lượt đo. Hai ca ban đầu chờ số lượng trên tab ẩn đã được sửa để mở tab và kiểm tra con số sau khi tải | chromium.log, ui-rerun.log |
| Sau khi siết bảo vệ trường nhập | Chạy lại 14 ca Chromium và 13 ca Firefox liên quan, đều qua, gồm nhập dữ liệu, hai người dùng, kiểm tra quyền và phiên bản. Không cộng số ca trùng vào 70 | suite-next.log, firefox.log |
| Kiểm tra API vận hành | 16/16 trên máy cục bộ, gồm RLS, đối chiếu SHA-256 bản sao và phân quyền. Chạy trong môi trường development | uat-local.log |
| SDK Kho dụng cụ | 8 nhóm đạt trên bản mẫu cuối, gồm cài đặt, lỗi và phục hồi khi nâng cấp, hai vai trò, giới hạn tenant, workflow, tệp, in, CSV, báo cáo nền. Kiểm tra ảnh kết xuất một trang A5. Chân trang, nhãn và dấu tiếng Việt đọc được. Dòng trạng thái và thời gian vẫn theo định dạng mặc định của Framework | toolroom-format.log, toolroom-author.pdf, toolroom-author.png |
| SMTP | Qua hai trường hợp từ chối và tin cậy CA riêng | smtp-next.log |

Các tệp author.pdf, author.png và toolroom-pdf.log ghi nhận lần thử mẫu mặc định A4 trước khi thêm mẫu A5. Tệp toolroom-staged.log ghi lần kiểm tra nâng cấp theo lô trước thay đổi bản in. PDF chỉ chứa dữ liệu tổng hợp.

### Lệnh kiểm tra chính

Cần DB dùng một lần đã migrate, tài khoản ứng dụng không có SUPERUSER hay BYPASSRLS, khóa thử HS256, rclone trên PATH và thư mục tệp riêng. Dùng khóa khác cho từng môi trường. Để chạy trình duyệt, chuẩn bị gói Marketplace và dịch vụ giả lập bằng e2e/provision-marketplace-fixture.mjs và e2e/provision-service-apps.mjs, cấu hình token thử và máy chủ như trong báo cáo gốc. Chạy ca thời gian độc lập với fixture hiệu năng.

```powershell
cargo test --workspace --offline --locked --no-fail-fast -- --include-ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm --filter @openviet-framework/web build
corepack pnpm --filter @openviet-framework/web build:erp
playwright test --config e2e/playwright.config.mjs --retries=0 --browser chromium
playwright test --config e2e/playwright.config.mjs --retries=0 --browser firefox metadata-parity metadata-workflow schema-restore form-layout frappe-survey-migration operation-permissions record-access spreadsheet-update role-workspaces workbench-shell
```

## Những gì chưa nghiệm thu

- Cần chuyển thủ công DocPerm, các tùy chỉnh lập trình, điều kiện workflow phức tạp và dữ liệu lịch sử không biểu diễn được. Tự động chuyển đổi chỉ dành cho tập con xác định trong SPEC 018.
- Chưa kiểm chứng nâng cấp trực tuyến với nhiều thế hệ máy chủ, khôi phục cả đợt thay đổi không tương thích hoặc chuyển chứng từ đã duyệt. Xóa và phục hồi vẫn hạn chế với DocType đích Link, bản có tệp, app ký và thay đổi schema.
- Chưa đo trực tiếp với máy chủ Frappe v16, chưa đo tải dài hạn, chưa xác nhận vận hành với IdP, dịch vụ lưu trữ ngoài, nhà cung cấp thư hoặc hệ ERP thực. Kiểm tra bản build ERP dùng chung chỉ bao phủ phần giao diện nằm trong Framework.
- Toàn bộ thay đổi ở checkout riêng. Không sửa kho ứng dụng, không push, merge hoặc triển khai production.
