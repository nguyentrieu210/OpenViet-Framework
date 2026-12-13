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

Bản 1 có tiêu đề, số lượng, mã tài sản, ghi chú nội bộ và workflow. Bản 2 thêm nguồn với giá trị mặc định legacy để một máy chủ v2 có thể ghi bản cũ trong lúc chuyển đổi. Ứng dụng gửi new khi tạo mới. Với chế độ mặc định, nạp v2 trên tất cả máy chủ ghi trước khi chạy. Dùng tài khoản quản trị nhìn thấy toàn bộ dữ liệu đích.

Hàm planV2 đọc theo ID, kiểm tra trạng thái và thu thập phiên bản của tối đa 100 nháp v1. Hàm migrateV2 gửi một lô qua client SDK, sau đó quét lại để kiểm tra trước khi đăng ký phiên bản cài đặt. Máy chủ khóa theo thứ tự ID, kiểm tra phiên bản, quyền, schema và ràng buộc. Một lỗi sẽ hoàn tác cả lô, bao gồm lịch sử và outbox. Khi có xung đột, đọc lại kế hoạch. Khi mất phản hồi, chạy lại sẽ bỏ qua bản đã chuyển. Với hơn 100 nháp cũ, mặc định dừng trước khi ghi. Phiếu v1 đã sang bước khác cần có phương án riêng. Không tự sửa phiếu đã duyệt.

Khi cần nâng cấp nhiều lô, gọi rõ ràng `await migrateV2Staged(requests)` trước bước đăng ký v2. Hàm quét kiểm tra tất cả bản cũ trước, đọc lại theo ID và ghi mỗi lô tối đa 100 dòng. Mỗi lô có giao dịch riêng. Lô đã hoàn thành vẫn được giữ nếu lô sau lỗi. Ngừng thêm và xóa phiếu khi quét để giữ phân trang ổn định. Nếu bị gián đoạn, chạy lại hàm rồi xác minh trước khi đăng ký. Tenant thử thứ hai có 101 nháp. Khi mô phỏng mất phản hồi sau lần ghi 100 bản đầu, chạy lại chỉ chuyển bản cuối và lần tiếp theo chuyển 0 bản.

Kịch bản cố tình cho hai dòng nhận cùng mã tài sản, kiểm tra cả hai vẫn là v1 và không có lịch sử ghi dở. Một lượt khác cập nhật số lượng sau khi đọc kế hoạch rồi thử áp dụng kế hoạch cũ. Việc ghi đồng thời được giữ. Phiếu phụ được xóa, phục hồi và xóa lại bằng SDK để không làm thay đổi báo cáo. Quản trị viên công bố mẫu A5 toolroom-slip có tiêu đề, đầu trang, chân trang và danh sách trường. In bằng phiên bản phiếu đã cũ phải trả 409. Nếu có pdftotext trên PATH, đặt OVF_VERIFY_PDF=yes để so sánh chữ tiếng Việt và ghi chú nội bộ trên hai bản in. Bản người lập nằm trong author.pdf ở thư mục thử nghiệm toolroom-* và phải ẩn cả nhãn lẫn nội dung ghi chú.

Kịch bản dùng module nội bộ và một thay đổi tương thích ngược. Server vẫn cần nạp metadata mới. Giao dịch chỉ bao gồm lô dữ liệu, không bao gồm khởi động tiến trình và ghi phiên bản cài đặt qua POST /api/admin/apps. Chưa bảo đảm nâng cấp không gián đoạn khi còn máy chủ v1 ghi dữ liệu.

## Nâng cấp khi vẫn có người dùng ghi

Với thay đổi tương thích, có thể chạy hai máy chủ cùng phiên bản Framework, một máy nạp module v1 và máy còn lại nạp module v2. Tất cả tiến trình ghi phải có cơ chế kiểm tra phiên bản tối thiểu. Cơ chế này áp dụng cho ứng dụng nội bộ đã cài, không thay thế quy trình Marketplace.

1. Kiểm tra trước các phiếu v1 không còn là bản nháp ở bước đầu. Xử lý riêng các phiếu đó. Bản v2 cần đọc được dữ liệu v1 và có giá trị mặc định tương thích khi người dùng cập nhật trực tiếp.
2. Chuyển lưu lượng ghi sang máy v2. Với tài khoản quản trị, gọi `POST /api/admin/apps` trên v2 với `{"app_id":"toolroom","settings":{"ovf_write_floor":{"Request":2}}}`. Nếu app có cấu hình khác, giữ cả các khóa đó khi gửi. Thao tác này đặt phiên bản cài đặt và chặn máy cũ ghi Request, không tự chuyển dữ liệu. Không thể hạ hoặc gỡ giới hạn đã bật qua API cài đặt.
3. Gọi `await migrateV2Online(requests)`. Hàm lấy ID lớn nhất ban đầu, đọc tiếp sau ID cuối mỗi trang và chỉ chuyển nháp còn ở v1. Khi gặp 404 hoặc 409, đọc lại tối đa ba lần. Nếu vẫn lỗi, dừng, xem lại dữ liệu rồi chạy lại. Mỗi lô tối đa 100 phiếu và có giao dịch riêng. Một lần quét cuối kiểm tra còn dữ liệu v1 hay không.
4. Đọc lại và đối chiếu kết quả trước khi ngừng máy cũ. HTTP 409 trên máy cũ cần được xử lý bằng cách chuyển yêu cầu sang máy hiện hành sau khi đọc lại phiên bản. Không có tự động chuyển tuyến.

Kịch bản chạy hai tiến trình thật trên cùng PostgreSQL. Một người sửa phiếu từ v1 sang v2 trước lần ghi đầu, sau đó có thêm và xóa phiếu trong lúc chuyển. Tổng cộng 102 phiếu do tác vụ chuyển, 1 phiếu do người dùng cập nhật. Sau khi khôi phục phiếu đã xóa, số lượng vẫn là 77. Không có ghi mới khi chạy lại. Có thể chạy từng lô khi người dùng vẫn thao tác, chưa kiểm chứng việc nâng cấp toàn bộ hạ tầng không gián đoạn.

## Dữ liệu đối chiếu

Một phiếu v1 có số lượng 2. Phiếu lập ở v2 được trả lại để sửa số lượng từ 3 lên 4, duyệt rồi hủy. Bản sửa đổi có số lượng 5. Lô nhập thêm một phiếu số lượng 6, thử lại cùng mã lô. Báo cáo cuối có ba bản nháp với tổng 13 và một phiếu đã hủy với tổng 4. Kịch bản kiểm tra cả quyền trường, chủ bản ghi, lịch sử, năm thông báo, nội dung tệp tải lại, phần đầu PDF, CSV và tác vụ report.snapshot hoàn tất.
