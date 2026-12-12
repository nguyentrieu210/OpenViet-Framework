# Nghiệm thu ứng dụng metadata trên OpenViet Framework

> Báo cáo này lưu kết quả tại mốc 4ecbb66. Xem [kết quả bổ sung theo Frappe v16](nghiem-thu-metadata-v16.md) về phục hồi, workflow, migration nhiều lô, in, thư và đo đồng thời.

Ngày 13/12/2026 · Nhánh cục bộ `codex/framework-frappe-parity-20261213` · Gốc `main` tại `406d0a06ba62593300eb0af30c6a1c9bf73b8588`.

**Kết luận trong phạm vi thử nghiệm.** Quản trị viên tạo được DocType, người lập và người duyệt làm việc trên hai phiên Workbench, app SDK giữ dữ liệu qua lần nâng cấp. Số lệnh SQL giảm 8 mỗi yêu cầu đo. Tìm kiếm nhanh hơn khoảng 42% ở p50. Chưa có bằng chứng tương đương toàn bộ Frappe, khả năng chịu tải production hay tốc độ so với Frappe.

Dùng Frappe Framework **v16** làm mốc chức năng. Các trang trực tuyến có thể thay đổi, không cố định bản vá. Đối chiếu [DocType](https://docs.frappe.io/framework/user/en/basics/doctypes), [bảng con](https://docs.frappe.io/framework/user/en/basics/doctypes/child-doctype), [REST](https://docs.frappe.io/framework/user/en/api/rest), [quyền tùy chỉnh từ v16](https://docs.frappe.io/framework/permission-types) và [migration](https://docs.frappe.io/framework/user/en/database-migrations). Giữ API, mô hình dữ liệu, quyền và runtime của OpenViet. Không chạy hay sao chép mã Frappe.

## Bảng khoảng cách

| Nhóm | Khoảng cách ở mốc nguồn | Đã xử lý và bằng chứng | Giới hạn còn lại |
|---|---|---|---|
| DocType và REST | Studio có form động, còn thiếu xóa bản nháp và tạo sửa đổi từ UI | `559c636` thêm DELETE có kiểm tra phiên bản, OpenAPI, audit và thao tác Workbench. `33f753f` kiểm tra ràng buộc qua API | Xóa logic giới hạn cho quản trị viên, không xóa dây chuyền. URL và cấu trúc REST theo OpenViet |
| Nhập DocType | Một số thuộc tính bị bỏ qua, có thể mất ràng buộc | `d93ed52` và `d09110e` kiểm tra xung đột và xem trước theo SPEC 018 | Cần rà soát quyền, workflow, độ chính xác và dữ liệu ngoài metadata |
| Quyền và workflow | Có Cedar, RLS và workflow nhưng đường submit/cancel trực tiếp có thể bỏ qua bước duyệt khai báo | `fa4e843` buộc dùng chuyển trạng thái khai báo trên hai runtime HTTP Framework. Thử hai phiên, khác tenant, quyền trường và bản ghi | Ứng dụng nhúng Rust giữ cấu hình riêng. Thông báo đã thử trong app, chưa thử giao thư SMTP |
| SDK và vận hành | Chưa có mẫu xuyên suốt nâng cấp dữ liệu và chạy worker | `9f1fde0` và `626f826` thêm client, app Kho dụng cụ, migration chạy lại được, kiểm tra báo cáo, PDF và tệp | Cần cửa sổ bảo trì. Không tự chạy migration tùy ý hoặc chuyển đổi chứng từ đã duyệt |
| Hiệu năng và tìm kiếm | Tra cứu quyền lặp, thời gian đợi cố định, danh sách ẩn vẫn tải, tìm tiếng Việt sai với locale C | `dc65059`, `e0b67ee`, `b3eb547`, `5f715f4` giảm truy vấn, sửa Unicode, rút ngắn chờ và bỏ lượt tải ẩn | Độ trễ API chưa giảm nhất quán. Chưa đo nhiều người dùng đồng thời |

## 1. Studio, biểu mẫu và SPEC 018

- `e2e/metadata-parity.spec.mjs` tạo bảng con ReceiptLine, phiếu Receipt, trường bắt buộc và duy nhất, Link tới demo.Category, bảng chi tiết, công thức số lượng nhân đơn giá. Tạo danh mục và 11 phiếu nền bằng API, sau đó thêm trường ghi chú qua Studio thành v2. Kiểm tra sắp xếp, trang 10 + 1 dòng, đổi nhanh B09 sang B03, Enter và lọc theo trạng thái. Form sinh tự động lưu 3 × 12,25 = 36,75 rồi cập nhật 4 × 12,25 = 49. Xóa trả 204, đọc lại 404, tổng còn 11. API từ chối mã trùng (409), Link sai, thiếu trường con và mã rỗng (422).
- `form-layout` và `schema-restore` kiểm tra tùy chỉnh, kiểm soát phiên bản và khôi phục thành phiên bản mới. `draft_deletion.rs` thử trong bộ nhớ và PostgreSQL, gồm từ chối sai quyền, tenant, phiên bản hoặc trạng thái. Chạy migration `0028_draft_deletion.sql` trước khi dùng bản mới. API `DELETE /api/docs/{app}/{doctype}/{id}?expected_version=N` chỉ cho bản nháp đọc được tại bước đầu. Chặn khi có tệp, app Marketplace hoặc DocType là đích Link, kể cả khi chưa có dòng tham chiếu. Giữ audit, sự kiện document.deleted và khóa tạo cũ, giải phóng giá trị duy nhất. Chưa có chức năng phục hồi riêng từng bản đã xóa.
- `POST /api/import/frappe` mặc định chỉ xem trước. `metadata-workflow` kiểm tra danh mục trống sau xem trước, người xem không được áp dụng (403), quản trị viên áp dụng một lần (201), trùng tên bị chặn (422). `frappe-survey-migration` đối soát mẫu tổng hợp có Link, dòng con và tệp. Password, thiếu đích Link/Table, tên trường trùng sau chuẩn hóa hoặc loại không hỗ trợ mang ràng buộc bắt buộc/duy nhất đều chặn áp dụng. Loại tùy chọn chưa biết bị bỏ qua kèm cảnh báo. Có cảnh báo tên thuộc tính chưa chuyển, không ghi giá trị. Tiền, số thực và phần trăm cần rà soát scale 2. HTML, múi giờ và nội dung tệp cần chuyển riêng. Không nhập bản sao cơ sở dữ liệu, mã Python, JavaScript, Jinja, hook, quyền, workflow hay migration Bench tự động.

## 2. Phân quyền, lịch sử và tự động hóa

`metadata-workflow` tạo nháp bằng API rồi dùng hai phiên trình duyệt độc lập. Người lập gửi, người duyệt trả kèm lý do, người lập gửi lại, người duyệt duyệt và hủy, người lập tạo bản sửa đổi với ID mới. Bản gốc giữ trạng thái hủy và nội dung cũ. `record-access` và `operation-permissions` kiểm tra quyền theo vai trò, chủ sở hữu, chia sẻ, phạm vi Link, che trường và quyền từng thao tác. Máy chủ dùng vai trò PostgreSQL NOSUPERUSER NOBYPASSRLS.

App mẫu kiểm tra trực tiếp các yêu cầu đọc khác tenant (404), đọc phiếu người khác, ghi và sắp theo trường ẩn, tự duyệt (403), bỏ qua workflow, sửa khi chờ duyệt (409) và từ chối thiếu lý do (400). Kiểm tra lịch sử đã che trường, liên kết nguồn của bản sửa đổi, thử lại yêu cầu và 5 thông báo tự động cho người lập.

## 3. App SDK Kho dụng cụ

Xem `examples/toolroom/README.md`, `acceptance.mjs` và `migrate-v2.mjs`. CLI tạo dự án riêng, test, build, cài v1, tạo phiếu, khởi động lại với module v2, cập nhật dữ liệu qua client rồi ghi phiên bản cài đặt. Chạy lại migration không đổi phiếu đã chuyển. ID và giá trị cũ được giữ. Không thêm nhánh xử lý riêng cho Kho dụng cụ trong lõi.

Một phiếu v1 số lượng 2, phiếu v2 sửa từ 3 lên 4 rồi duyệt và hủy, bản sửa đổi 5 và lô nhập 6 cho kết quả ba bản nháp tổng 13 và một phiếu hủy tổng 4. Kiểm tra xem trước và thử lại lô nhập, CSV, nội dung tệp tải về, PDF 873.491 byte và worker hoàn thành report.snapshot. Kiểm tra PDF của app mẫu ở mức định dạng, chưa đối chiếu bố cục từng trang. Migration chạy từng giao dịch theo bản ghi, chỉ nâng bản nháp bước đầu, dừng khi gặp chứng từ cần đánh giá. Chưa có rollback cả lô hay nâng cấp trực tuyến trong lúc người dùng đang ghi.

## 4. Đo trước và sau

Windows x64, Rust dev tắt thông tin debug trong profile, Node 24.20.0, PostgreSQL 18.7 UTF8, locale C, worker tắt. Mỗi bản dùng DB riêng khôi phục từ cùng ảnh 1.024 demo.Task tổng hợp, áp dụng migration cần thiết. Mốc trước là mã gốc `406d0a06`, sau là backend `e0b67ee` và Workbench `5f715f4`. Chạy tuần tự trên một máy. Phân vị lấy theo thứ hạng gần nhất. Tất cả thời gian tính bằng mili giây.

### Qua HTTP

Một client, 8 lần làm nóng và 60 mẫu mỗi thao tác. Bao gồm đọc JSON. Hai bản bắt đầu với cùng ID và phiên bản 1. Đếm chênh lệch pg_stat_statements của ovf_app trên DB đo, gồm cả lệnh giao dịch và thiết lập tenant.

| API | p50 trước → sau | p95 trước → sau | Lệnh SQL/lần trước → sau |
|---|---:|---:|---:|
| Danh sách 25 dòng | 15,881 → 15,942 | 22,953 → 22,646 | 33 → 25 |
| Lọc priority ≥ 4, trả trang 25 trong 256 dòng | 15,894 → 15,821 | 22,064 → 22,989 | 33 → 25 |
| Đọc chứng từ bằng GET | 15,620 → 15,920 | 16,599 → 16,566 | 32 → 24 |
| Lưu bằng PATCH | 15,781 → 15,844 | 17,619 → 17,901 | 41 → 33 |

Gộp đọc thành viên và người dùng trong cùng truy vấn, đối chiếu danh tính trên cùng kết quả và sắp xếp theo timestamp gốc. Giảm 8 lệnh SQL mỗi yêu cầu, tương đương 19,5–25%. p95 của lọc và lưu tăng lần lượt 0,925 và 0,282 ms. Một lượt đơn chưa chứng minh giảm độ trễ API. Bài thử `query_precision.rs` phát hiện trường hợp tìm “đất việt” không khớp chữ hoa ở locale C. Đã sửa bằng [pg_c_utf8 của PostgreSQL 17 trở lên](https://www.postgresql.org/docs/17/collation.html) trên hai toán hạng và chạy lại PostgreSQL.

### Qua Workbench

Chromium 159.0.8154.6, 4 lần làm nóng và 30 mẫu mỗi thao tác, bản build Web, giới hạn riêng cho môi trường đo 1.000 yêu cầu/phút cho cả hai bản. Tính từ thao tác Playwright đến khi điều kiện trên giao diện thỏa và qua hai khung hình. Thời gian bao gồm chi phí tự động hóa. Không cộng số lệnh SQL từ bảng API cho trình duyệt.

| Giao diện | p50 trước → sau | p95 trước → sau |
|---|---:|---:|
| Chuyển sang danh sách và tải trang đầu | 101,841 → 101,224 | 123,276 → 106,965 |
| Tìm kiếm “Fixture 1000” còn một dòng | 433,523 → 250,021 | 435,041 → 267,308 |
| Mở form từ dòng đã tải | 82,882 → 82,961 | 98,887 → 84,199 |
| Lưu và thấy xác nhận đúng phiên bản mới | 93,356 → 91,961 | 124,476 → 119,958 |

Tìm kiếm chờ 180 ms thay cho 350 ms từ ba ký tự, Enter gửi ngay và yêu cầu cũ được hủy. Mở form dùng dữ liệu dòng đã tải. Lượt thăm dò ban đầu chờ cả GET danh sách ẩn sau PATCH và ghi nhận p50 lưu tăng từ khoảng 94 lên 124 ms. Sau khi loại tải ẩn, đo lại **cả hai bản** với cùng điều kiện xác nhận hiển thị. Trong 30 lần lưu, số GET danh sách khi đang ở form giảm từ 60 xuống 0. Khi trở lại danh sách, Workbench vẫn tải dữ liệu mới. Không suy rộng chênh lệch nhỏ của p50 lưu thành tăng tốc ổn định.

### Tái hiện phép đo

1. Dùng cụm PostgreSQL trống riêng, bật pg_stat_statements, đặt PGHOST=127.0.0.1, PGPORT, PGDATABASE, thông tin psql, API loopback qua OVF_API_PROXY, OVF_AUTH_SECRET thử nghiệm và OVF_DISPOSABLE_DB=yes. Dùng vai trò ovf_app cho API. Không đặt biến bí mật vào Git.
2. Chạy `node scripts/metadata-benchmark.mjs --seed` trên bản gốc sau migrate, chụp bằng pg_dump, rồi pg_restore riêng cho từng lượt API và Web. Trỏ API và psql đến đúng DB, chạy migration theo phiên bản trước khi đo. Dùng cùng script đo của nhánh này cho cả hai bản. Chạy `node scripts/metadata-benchmark.mjs` để ghi JSON.
3. Với Web, chạy preview trỏ đến API, đặt OVF_E2E_BASE_URL trên 127.0.0.1, OVF_RATE_LIMIT_PER_MIN=1000 trên máy chủ thử và OVF_BENCH_RESULT là tệp JSON đích. Dùng Playwright với `test --config e2e/playwright.config.mjs --retries=0 metadata-timing`. Tách hai phép đo vì cả hai đều sửa phiếu.

## 5. Kiểm chứng và phạm vi áp dụng

| Kiểm tra | Kết quả |
|---|---|
| Rust workspace, có PostgreSQL | 188 ca riêng biệt qua, trong đó 25 ca PostgreSQL. Không đếm lần tiến trình con chạy lại table_http_smoke |
| PostgreSQL khối lượng lớn | Đã qua khôi phục nguyên tử 50.001 dòng, gói 96.890.832 byte. Đã qua tổng hợp nền và xuất CSV 100.001 dòng. Tổng hai lượt Rust là **190 ca**, gồm **27 ca PostgreSQL** |
| Chromium, Web và API PostgreSQL cục bộ | 13/13 qua, 1 worker, 0 lần thử lại, 28 giây. Gồm ca trình duyệt và ca gọi API trong Playwright. Hai lượt đo riêng không cộng vào 13 ca |
| Ứng dụng mẫu | 5 nhóm kiểm tra qua với API thật, hai bản module và worker. Tệp và tài khoản đều tổng hợp |
| TypeScript và Vite | `corepack pnpm typecheck`, `corepack pnpm build` và `corepack pnpm build:erp` qua. Vite cảnh báo một số chunk lớn hơn 500 kB. Chỉ xác nhận build frontend ERP dùng chung, chưa nghiệm thu nghiệp vụ trên máy chủ ERP độc lập |

Dùng PostgreSQL cục bộ chỉ lắng nghe loopback với DB tách cho kiểm thử, app và đo hiệu năng, không có kết nối đến hệ thống nghiệp vụ. Giới hạn số tiến trình biên dịch và tắt incremental để phù hợp ổ C. Bài `cloud::drive::tests::local_round_trip` cần rclone nhưng không tìm thấy trong PATH, chưa chạy. Không kiểm tra IdP thật, dịch vụ đám mây, máy in vật lý hoặc môi trường production.

Các lệnh Rust dùng Cargo.lock và cache cục bộ. Phải trỏ DATABASE_URL tới PostgreSQL thử nghiệm riêng trước khi chạy. Có thể dùng thêm `--offline` khi cache đã đủ.

```powershell
cargo test --workspace --locked --no-fail-fast -- --include-ignored --test-threads=1 --skip local_round_trip --skip postgres_archive_over_50000_rows_and_64_mib_restores_atomically --skip postgres_complete_background_aggregate_and_csv_exceed_100000_rows
cargo test --workspace --locked --no-fail-fast --test backup_archives --test large_data_operations -- --ignored --test-threads=1
```

Với E2E, dùng API thử nghiệm chế độ HS256, Vite preview, Chromium, OVF_AUTH_SECRET thử nghiệm, OVF_E2E_BASE_URL và ba token thử nghiệm OVF_E2E_TOKEN, OVF_E2E_GRID_TOKEN, OVF_E2E_VIEWER_TOKEN. Hai token cuối là admin và viewer cùng tenant. Chuẩn bị gói cục bộ bằng `node e2e/provision-marketplace-fixture.mjs <thư-mục-thử>` và dùng các biến được in ra trước khi khởi động API. Chạy từ thư mục gốc với Playwright đã cài.

```powershell
playwright test --config e2e/playwright.config.mjs --retries=0 complete-experience spreadsheet-update role-workspaces metadata-workflow metadata-parity schema-restore form-layout frappe-survey-migration operation-permissions record-access
```

Các lần chạy đầu đã phát hiện vấn đề tìm kiếm Unicode, truy vấn thừa khi lưu, bộ chọn trùng hàng ẩn của bảng con và gói Marketplace chưa được nạp. Đã sửa truy vấn, giới hạn kiểm tra vào ô hiển thị, nạp gói ký tạm và chạy lại. Phạm vi kiểm tra theo luồng nêu trên. Chưa chạy mọi tệp E2E của kho, kiểm thử đa trình duyệt, đo độ sẵn sàng vận hành hay đo trực tiếp một máy chủ Frappe.
