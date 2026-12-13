# Mua hàng · ứng dụng tham chiếu cho OpenViet

Ứng dụng dùng metadata độc lập và SDK, không cần sửa mã lõi khi cài. Dùng với dữ liệu thử tại máy cục bộ.

| DocType | Vai trò trong luồng |
| --- | --- |
| Supplier và Item | Danh mục nhà cung cấp và vật tư có mã duy nhất |
| Line | Dòng hàng nhúng, liên kết vật tư, chặn số lượng và giá không dương |
| Order | Đơn mua, chọn nhà cung cấp, tính tổng số lượng và tiền |
| Receipt | Nhận hàng, liên kết đơn mua, tính lại từ dòng thực nhận |
| Invoice | Hóa đơn, tham chiếu phiếu nhận và số hóa đơn |
| Payment | Thanh toán, tham chiếu hóa đơn và số giao dịch |

Người mua tạo và gửi phiếu. Người duyệt trả lại, duyệt hoặc hủy có lý do. Mỗi thao tác gửi thông báo trong ứng dụng. Máy chủ kiểm tra vai trò, người tạo, phiên bản, trường liên kết, khóa duy nhất và giá trị dương. Dùng một cách ghi mã liên kết nhất quán trong tích hợp. Khóa duy nhất áp dụng cho giá trị Link đã nhập. Mã phiếu và UUID có thể cùng trỏ tới một phiếu nhưng là hai chuỗi khác nhau.

## Chạy thử

Dùng hai tệp thực thi cùng bản phát hành. Chạy từ thư mục gốc Framework. Biến DATABASE_URL phải trỏ đến PostgreSQL riêng tên parity_* ở 127.0.0.1 với vai trò không có SUPERUSER hoặc BYPASSRLS. Chỉ đặt OVF_DISPOSABLE_DB=yes cho cơ sở dữ liệu được tạo riêng cho thử nghiệm. Đối số cuối là thư mục làm việc tạm đã tồn tại, có thể bỏ qua.

```sh
ovf-cli app lint examples/procurement
ovf-cli app test examples/procurement
ovf-cli migrate
node examples/procurement/acceptance.mjs target/debug/ovf-cli target/debug/ovf-server
```

Trên Windows thêm đuôi .exe. Script tự tạo tenant và khóa xác thực tạm, biên dịch module, chạy API cục bộ, dùng client sinh từ CLI và dừng máy chủ sau kiểm thử. Kịch bản sinh v2 từ v1, thêm ghi chú tùy chọn vào đơn mua và lấy đề xuất giới hạn ghi từ app plan trước khi cài v2. Mẫu giữ lại thư mục dự án thử và dữ liệu trong DB riêng để kiểm tra.

## Phạm vi đối soát

Ví dụ nhận đủ một lần, lập một hóa đơn và thanh toán toàn bộ bằng một loại tiền. Hai dòng 3 × 10,15 và 2 × 0,29 cho 5 đơn vị và 31,03. Script kiểm tra hàng đã nhận khớp đơn và so sánh tổng tiền từ bốn báo cáo. Người duyệt cần đối chiếu trước khi duyệt. Việc so khớp liên chứng từ trong script chưa phải ràng buộc nguyên tử của máy chủ. Không dùng ví dụ này thay cho sổ kho, sổ cái, thuế, công nợ hoặc thanh toán ngân hàng. Chưa xử lý giao nhiều đợt, phân bổ, đảo bút toán hay việc hủy chứng từ đã có phiếu kế tiếp.
