# Nghiệm thu năm nhóm năng lực OpenViet Framework

Ngày 13/12/2026 · Nhánh codex/framework-frappe-parity-20261213 · Mốc trước 6ac9825 · Mã kiểm chứng đến 9490aa0

**Kết luận.** Đã chạy trực tiếp Frappe v16.10.0 và OpenViet với dữ liệu tổng hợp. Cả năm nhóm đều có phần triển khai và bằng chứng thực thi. Chưa đủ cơ sở kết luận ngang toàn bộ Frappe v16 hoặc đạt điều kiện vận hành production. Chỉ sửa Framework. Không push, merge hoặc triển khai bên ngoài.

## Bảng nghiệm thu

| Nhóm | Đã kiểm tra | Phạm vi còn thiếu |
| --- | --- | --- |
| Low-code | Studio tạo bảng con, chặn dòng âm, tổng một cột, tổng tích hai cột và công thức nối tiếp. Chromium và Firefox tạo phiếu có Link, nâng phiên bản, sửa, xóa và khôi phục. Rust kiểm tra đầu vào và tính thập phân chính xác. Quyền ẩn bảng che cả hai tổng trong app mẫu | Chỉ nhận bảng bắt buộc và cột số bắt buộc. Chưa có quyền riêng cho từng cột con, mọi kiểu công thức hoặc toàn bộ trình thiết kế Frappe |
| Phát triển app | CLI kiểm thử công thức từ fixture, so sánh hai bản app ngoại tuyến, xuất thay đổi và phần giới hạn ghi cần bổ sung. Từ chối đổi hợp đồng hoặc không tăng phiên bản. SDK nhiều máy chủ và ba ca kiểm tra retry đạt | Chưa thay thế mọi lệnh Bench, cài môi trường, tự điều phối toàn bộ rollout, hoàn tác dữ liệu hoặc kiểm tra quyền thực tế bằng một lệnh |
| Vận hành | Hai API chịu tải, mất phản hồi sau commit, tranh chấp ghi, tắt và khởi động lại một API. Thử riêng chuyển PostgreSQL sang standby đã bắt kịp. Nâng app trực tuyến với hai máy ghi | Một máy vật lý. Chưa có quorum, tự động bầu primary, kiểm tra mất mạng kéo dài, mất cả vùng hoặc tải nhiều ngày. Workbench cần bộ cân bằng tải khi triển khai |
| Ứng dụng ERP tham chiếu | Mua hàng dùng 7 DocType, 5 ca CLI, 2 người nghiệp vụ, 4 chứng từ đã duyệt và 4 báo cáo trùng khớp. Tái kiểm tra 10 nhóm Kho dụng cụ và build ERP dùng chung | Chưa triển khai đầy đủ kế toán, thuế và sổ kho. Script đối soát trong tình huống nhận đủ và thanh toán toàn bộ. Chưa khóa chéo mọi chứng từ bằng một giao dịch. Chưa chạy bộ ERP bên ngoài |
| Đo trực tiếp | 480 mẫu REST, cùng nội dung dữ liệu nghiệp vụ, một máy khách, kiểm tra kết quả trước khi tính phân vị | Khác hệ điều hành và cấu hình máy chủ. Không so tốc độ giao diện, tải đồng thời của Frappe, độ trưởng thành hay hệ sinh thái |

Đối chiếu [bảng con](https://docs.frappe.io/framework/user/en/basics/doctypes/child-doctype), [Bench](https://docs.frappe.io/framework/user/en/bench/bench-commands), [REST](https://docs.frappe.io/framework/user/en/api/rest) và [bản phát hành v16.10.0](https://github.com/frappe/frappe/releases/tag/v16.10.0). Tài liệu trực tuyến có thể thay đổi. Bản thực thi tham chiếu được ghim theo tag. Không chuyển mã nguồn Frappe vào Framework.

## Luồng mua hàng

[App mẫu](../examples/procurement/README.md) do CLI build thành module riêng. Đơn mua có hai dòng 3 × 10,15 và 2 × 0,29. Máy chủ lưu 5 đơn vị, tổng 31,03. Thiếu nhà cung cấp, mã vật tư không có, số lượng âm đều bị từ chối. Người mua không tự duyệt. Chứng từ đã duyệt không sửa được qua PATCH. Không tạo thêm phiếu nhận hoặc thanh toán bằng cùng chuỗi tham chiếu. Kiểm tra lịch sử thanh toán và phân quyền người xem.

Lệnh app plan xác định Order v1 → v2 thêm buyer_note tùy chọn. Kích hoạt giới hạn ghi, chặn tạo từ máy chủ v1, bảo toàn chứng từ đã duyệt ở v1 và tạo chứng từ v2. App Kho dụng cụ kiểm tra riêng chuyển bản nháp theo lô, mất phản hồi, tiếp tục chuyển dữ liệu và phát sinh cập nhật đồng thời. Xem [SDK](app-sdk.md) và [giới hạn nâng cấp](nghiem-thu-mo-rong-v16.md).

## Đo trực tiếp REST

Đơn vị mili giây. Mỗi cột ghi p50 / p95. Tính bằng thứ hạng gần nhất, sau 8 lượt làm nóng và 60 lượt đo mỗi thao tác mỗi hệ thống. Đảo thứ tự hai hệ thống sau từng cặp. Mỗi lượt gồm HTTP, đọc nội dung, giải mã JSON và xác nhận kết quả.

| Thao tác | OpenViet | Frappe 16.10.0 |
| --- | ---: | ---: |
| Danh sách 25 dòng | 15,273 / 23,202 | 32,742 / 37,715 |
| Lọc ưu tiên ≥ 4 | 15,808 / 24,438 | 32,665 / 49,908 |
| Đọc một phiếu | 13,824 / 21,116 | 31,992 / 55,023 |
| Lưu thay đổi tiêu đề | 17,672 / 23,925 | 59,101 / 87,684 |

Kiểm tra đủ 1.024 tiêu đề, mức ưu tiên, trạng thái và 256 dòng sau lọc trước khi đo. Đọc và sửa cùng bản Fixture 11. OpenViet dùng demo.Task, bearer HS256, PATCH có expected_version, Windows x64, Rust dev, PostgreSQL 18.7. Frappe dùng OVF Bench Task có theo dõi thay đổi, token Administrator, PUT, Ubuntu 24.04 trên WSL2, Python 3.14.3, Gunicorn 23 một worker sync, PostgreSQL 16.16 và Redis 7.0.15. Tắt worker OpenViet và scheduler Frappe. Cùng máy khách Node 24, đường đi qua WSL và chi phí tạo kết nối khác nhau. OpenViet trả thêm tổng số bản và metadata. Không suy rộng độ chênh lệch thành ưu thế chung của Framework. PostgreSQL ở bản Frappe này có cảnh báo thử nghiệm khi tạo site.

Không đếm SQL trong lượt so trực tiếp. [Số đo nội bộ trước và sau](nghiem-thu-mo-rong-v16.md) có tập dữ liệu và số lệnh SQL riêng. Đo REST trước khi bổ sung kiểm tra fixture của CLI và thay đổi client nhiều máy chủ. Script REST dùng fetch trực tiếp. Không đo lại tốc độ Workbench trong vòng này.

## Khả năng phục hồi

Tám máy khách, hai tiến trình API trên cùng cơ sở dữ liệu thử. Xen kẽ đọc, danh sách, ghi, nghỉ 20 ms giữa thao tác. Dừng API thứ nhất khoảng giây 90, API thay thế sẵn sàng khoảng giây 151,5. Sau khi tiến trình dừng, lần đọc thành công đầu tiên từ nhóm khách ban đầu gắn với nó mất 27 ms tính từ lúc dừng xong. Script chủ động gửi PATCH sang máy thứ hai trước sự cố. SDK tự thử lại GET và tạo có khóa ổn định. Không tự gửi lại PATCH. Tám yêu cầu cùng sửa một phiên bản cho 1 thành công và 7 xung đột 409. Cắt phản hồi sau commit và gửi lại sang API thứ hai chỉ tạo một bản.

| 300 giây, 39.148 thao tác | Mẫu | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Đọc | 13.052 | 23,243 | 34,801 |
| Danh sách | 13.048 | 24,133 | 36,235 |
| Lưu | 13.048 | 32,630 | 133,905 |

p95 lưu cao. Chạy đồng thời với kiểm thử trình duyệt và một phần biên dịch trên máy giới hạn tài nguyên. Chưa tách được nguyên nhân hoặc xác lập ngưỡng tải cam kết. Không gộp số liệu bài tải với phép đo Frappe.

Trong bài thử độc lập dùng pg_basebackup và sao chép vật lý PostgreSQL 18.7, /api/ready trả 503 trên standby. Chờ WAL áp dụng đến 0/3034C20, dừng API và primary cũ, chủ động promote bản sao. API sẵn sàng sau 1.491 ms tính từ lúc bắt đầu dừng máy ghi. Đọc đúng dữ liệu, gửi lại cùng khóa vẫn một bản, cập nhật lên v2 và từ chối ghi cũ. Thời gian này không bao gồm bắt kịp WAL và không phải cam kết RTO. Bài đầu vướng ống xuất tiến trình pg_ctl trên Windows. Bài cuối tách đầu ra pg_ctl và xác nhận tắt hai cụm thử.

## Kiểm tra và tái lập

- Build Rust workspace đạt. 118 ca Rust đạt, có PostgreSQL, không cộng ca con table_http_smoke hai lần. Chỉ chạy các thư viện, binary CLI và bốn bộ tích hợp được chỉ định.
- Typecheck, Web và ERP qua. Vite cảnh báo chunk trên 500 kB. Chromium 73 ca đạt, bỏ riêng metadata-timing do cần ảnh dữ liệu riêng. Firefox 12 ca liên quan đạt. Chromium chạy trước bổ sung fixture CLI, Firefox sau bản build cuối. Windows khóa tệp máy chủ khi đang chạy bài tải, build lại thành công sau khi dừng.
- Bằng chứng gồm compare5.json, soak5.json, promoted5.log, proc-final5.log, toolroom5.log, rust-sdk5.log, chromium.log, firefox.log và nhật ký build. Chạy node verify5.mjs trong thư mục đã giải nén để kiểm tra số mẫu, phân vị và SHA-256. Xem frappe-fixture5.md trong gói cho dữ liệu đối chứng.
- Dùng PostgreSQL thử riêng trên loopback, vai trò ứng dụng NOSUPERUSER NOBYPASSRLS, OVF_DISPOSABLE_DB=yes và cấu hình tạm như [mốc trước](nghiem-thu-mo-rong-v16.md). Mặc định cluster-resilience chạy 60 giây, đặt OVF_SOAK_SECONDS=300 để tái lập. postgres-promotion yêu cầu công cụ PostgreSQL 18 trên PATH và tự tạo hai cụm tạm.

```sh
cargo build --workspace --offline --locked
cargo test --workspace --offline --locked --lib --bin ovf-cli --test writer_floor --test spreadsheet_update --test frappe_permissions --test draft_deletion --no-fail-fast -- --include-ignored --test-threads=1
corepack pnpm typecheck
corepack pnpm --filter @openviet-framework/web build
corepack pnpm --filter @openviet-framework/web build:erp
node --test scripts/replica-client.test.mjs
node examples/procurement/acceptance.mjs target/debug/ovf-cli.exe target/debug/ovf-server.exe
node scripts/cluster-resilience.mjs target/debug/ovf-cli.exe target/debug/ovf-server.exe
node scripts/postgres-promotion.mjs target/debug/ovf-cli.exe target/debug/ovf-server.exe
```

Chỉ chạy các script thử trong môi trường cô lập. Không dùng token thật. Tắt các cụm thử sau khi chạy. Không cấp quyền triển khai, không đưa dữ liệu ngoài vào bản phân phối.
