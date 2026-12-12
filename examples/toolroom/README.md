# Kho dụng cụ

Ứng dụng mẫu tạo phiếu mượn bằng SDK, không cần đăng ký mã Rust riêng cho từng app. Script dùng hai thư mục module khác nhau, cùng cơ sở dữ liệu thử nghiệm. Mỗi lượt có một tenant mới, một quản trị viên cài app, một người lập phiếu, một người duyệt và một tài khoản thuộc tenant khác.

## Tái hiện

Dùng PostgreSQL 17 trở lên, UTF8, trên 127.0.0.1 với tài khoản thử nghiệm NOSUPERUSER NOBYPASSRLS và quyền tạo schema. Dùng cơ sở dữ liệu trống dành cho kiểm thử, không dùng dữ liệu thật. Từ thư mục gốc Framework, đặt DATABASE_URL cho cơ sở dữ liệu đó, OVF_DISPOSABLE_DB=yes và OVF_API_PROXY=http://127.0.0.1:18179 trên một cổng trống. Đặt OVF_OUTBOX_POLL_SECS=1 để rút ngắn thời gian chờ worker. Với Windows, chạy các lệnh sau và thay đường dẫn cuối bằng một thư mục ghi được có sẵn.

```powershell
cargo build --locked
./target/debug/ovf-cli.exe migrate
node examples/toolroom/acceptance.mjs target/debug/ovf-cli.exe target/debug/ovf-server.exe ..
```

Script tạo dự án độc lập trong thư mục toolroom-* bằng lệnh app new, tạo schema Request, chạy app test và app build cho từng phiên bản, rồi khởi động API cục bộ với OVF_MODULES_DIR tương ứng. Mỗi lần kết thúc đều đóng API do chính script khởi động. Dữ liệu và tệp mẫu vẫn còn trong môi trường thử nghiệm.

## Nâng cấp

Bản 1 có tiêu đề, số lượng, ghi chú nội bộ và workflow. Bản 2 thêm trường chọn nguồn. Khi đã nạp metadata v2 và tạm ngừng ghi, quản trị viên chạy migrateV2 bằng client do CLI sinh. Chương trình phân trang theo ID cố định, chỉ cập nhật bản nháp v1 ở bước đầu qua PATCH kèm phiên bản. Nếu gặp chứng từ đã đi tiếp trong quy trình thì dừng để người quản trị lập phương án riêng. Không viết lại chứng từ đã duyệt. Chạy lại sẽ bỏ qua bản đã chuyển đổi. Từng bản ghi được lưu trong giao dịch riêng. Sau kiểm tra, script cập nhật phiên bản cài đặt của tenant qua POST /api/admin/apps.

Quy trình này áp dụng cho module nội bộ đã biết nguồn gốc. Thay đổi metadata được nạp khi khởi động máy chủ. API cài đặt ghi phiên bản tenant, không tự tải mã hoặc tự chạy migration của app. Chưa chứng minh nâng cấp trực tuyến khi có ghi đồng thời hoặc khôi phục toàn bộ đợt chuyển đổi trong một giao dịch.

## Dữ liệu đối chiếu

Một phiếu v1 có số lượng 2. Phiếu lập ở v2 được trả lại để sửa số lượng từ 3 lên 4, duyệt rồi hủy. Bản sửa đổi có số lượng 5. Lô nhập thêm một phiếu số lượng 6, thử lại cùng mã lô. Báo cáo cuối có ba bản nháp với tổng 13 và một phiếu đã hủy với tổng 4. Kịch bản kiểm tra cả quyền trường, chủ bản ghi, lịch sử, năm thông báo, nội dung tệp tải lại, phần đầu PDF, CSV và tác vụ report.snapshot hoàn tất.
