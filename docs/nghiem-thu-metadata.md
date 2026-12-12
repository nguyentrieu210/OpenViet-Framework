# Đối chiếu luồng ứng dụng metadata

Mốc nguồn là OpenViet Framework 406d0a06 ngày 13/12/2026. Chọn Frappe Framework v16 làm mốc chức năng. Tài liệu trực tuyến cập nhật liên tục, không cố định bản vá. Không chạy mã Frappe. Đối chiếu [DocType](https://docs.frappe.io/framework/user/en/basics/doctypes), [REST](https://docs.frappe.io/framework/user/en/api/rest), [quyền tùy chỉnh từ v16](https://docs.frappe.io/framework/permission-types) và [migration](https://docs.frappe.io/framework/user/en/database-migrations).

| Nhóm | Đã có ở mốc nguồn | Khoảng cách cần kiểm chứng hoặc sửa |
| --- | --- | --- |
| DocType, CRUD | Studio có Link, Table, công thức, phiên bản và danh sách động | Chưa có xóa bản nháp qua API hoặc form. Cần thử UI xuyên suốt sau thay đổi schema. |
| Nhập metadata | SPEC 018 có xem trước và áp dụng theo tenant | Chưa báo rõ thuộc tính bị bỏ, xung đột tên sau chuẩn hóa và mất ràng buộc. |
| Quyền, quy trình | Cedar, RLS, trường ẩn, vai trò, workflow, outbox, API sửa đổi | Kiểm tra hai người, chặn vượt quyền, giữ lịch sử và thông báo. Chưa có giao diện sửa đổi từ bản hủy. |
| SDK và vận hành | CLI xây manifest, cài app, báo cáo, in và tác vụ nền | Chứng minh dữ liệu qua phiên bản app bằng migration có thể chạy lại, không giả định chạy được Bench. |
| Hiệu năng | Đọc metadata và quyền theo yêu cầu | Đo chi phí truy vấn lặp, sắp xếp thời gian, bảo toàn kiểm tra quyền. |

## Phép đo API nội bộ

PostgreSQL 18.7 cục bộ, Windows x64, Rust dev không debug symbols, Node 24.20.0, một client HTTP tuần tự. Tạo 1.024 demo.Task qua API theo lô. Dùng pg_dump trước khi đo và pg_restore sang DB riêng cùng cụm. Hai lượt cùng ID đầu, phiên bản 1, không bật worker. Mỗi phép có 8 lần làm nóng và 60 mẫu. Phân vị theo thứ hạng gần nhất. Đếm delta pg_stat_statements của ovf_app trên DB tương ứng, gồm cả BEGIN, thiết lập tenant và COMMIT. Thời gian gồm HTTP và đọc JSON. Mở form ở đây là GET chứng từ, chưa tính dựng giao diện.

| Thao tác | p50 trước → sau (ms) | p95 trước → sau (ms) | Lệnh SQL/lần |
| --- | --- | --- | --- |
| Danh sách 25 dòng | 15,812 → 15,956 | 17,126 → 17,712 | 33 → 25 |
| Lọc 256 dòng, trang 25 | 15,944 → 15,982 | 20,969 → 16,577 | 33 → 25 |
| Đọc chứng từ | 15,741 → 15,821 | 16,372 → 16,796 | 32 → 24 |
| Lưu PATCH | 15,878 → 15,690 | 22,672 → 17,326 | 41 → 33 |

Bản tối ưu gộp tra cứu membership và người dùng theo cùng snapshot, so khớp danh tính trên kết quả đó, sắp xếp theo timestamp gốc. Mỗi yêu cầu giảm 8 lệnh. p95 lọc và lưu giảm trong lượt này, p95 danh sách và đọc tăng nhẹ. Không kết luận tốc độ chung từ một lượt, không so tốc độ với Frappe.

Để lặp lại dùng cụm trống riêng, bật pg_stat_statements, khai báo PGHOST=127.0.0.1, PGPORT, PGDATABASE, thông tin psql, OVF_API_PROXY trỏ API loopback, OVF_AUTH_SECRET thử nghiệm và OVF_DISPOSABLE_DB=yes. Chạy node scripts/metadata-benchmark.mjs --seed một lần rồi chụp dữ liệu. Trên từng bản khôi phục chạy node scripts/metadata-benchmark.mjs.
