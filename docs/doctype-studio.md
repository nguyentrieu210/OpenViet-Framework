# DocType Studio và vòng đời chứng từ

## Phạm vi tổ chức

Trong Developer Studio → Phân quyền RBAC → Cơ cấu tổ chức, tạo công ty, chi nhánh, phòng ban hoặc nhóm. Chọn người dùng nội bộ đang hoạt động làm thành viên. Người phụ trách phải thuộc đơn vị. Mỗi tổ chức có tối đa 100 đơn vị và 32 bộ lọc. GET và PUT /api/organization/structure dùng revision để ngăn ghi đè thay đổi đồng thời.

Gán cho đơn vị đúng giá trị đang lưu tại trường Link cố định trên chứng từ. Nếu chứng từ lưu mã thì dùng mã, nếu lưu UUID thì dùng UUID. Thêm bộ lọc theo vai trò, DocType và trường Link. Bật tùy chọn cấp dưới để đưa cả cây con vào phạm vi. Nhiều đơn vị của cùng một bộ lọc được hợp lại. Các bộ lọc áp dụng đồng thời phải cùng thỏa mãn. Không có đơn vị phù hợp thì không có bản ghi phù hợp. Quản trị viên được miễn bộ lọc này.

Trong ma trận quyền, chọn vai trò để chỉnh và lưu. Bản sao và sửa đổi từ bản hủy cần cả quyền đọc nguồn và tạo mới. Share cần cấp rõ ràng cho người tạo chứng từ nếu họ không phải quản trị viên. Người nhận vẫn phải có quyền đọc DocType, chịu kiểm tra phạm vi và trường ẩn.

## Cấu hình không cần biên dịch

Trong phần Tùy biến biểu mẫu của DocType tích hợp sẵn, đổi nhãn, nhóm và thứ tự. Có thể thêm tối đa 64 trường tùy chọn với tiền tố custom_ thuộc các kiểu text, textarea, integer, boolean, date, phone, email và url. Các trường lưu trong metadata riêng theo tổ chức, chỉ cho thêm. Khôi phục bố cục giữ lại các trường và dữ liệu. Thay đổi phiên bản làm hết hiệu lực các nhãn và bố cục cũ. Máy chủ kiểm tra lại tên và kiểu trường bổ sung khi dựng metadata. Xung đột cần được giải quyết trước khi nâng cấp. Các gói Marketplace ký số và bảng con chưa hỗ trợ thêm trường theo cách này.

Trong trình tạo Custom DocType, Single giữ tối đa một bản ghi cho mỗi tổ chức. Single không dùng quy trình duyệt, cấp số hoặc bảng con làm DocType chính. Mỗi khóa ghép có 2–8 trường bắt buộc hỗ trợ unique. Việc thay đổi khóa ghép, công thức hoặc Single khi đã có bản ghi cần một đợt chuyển đổi dữ liệu riêng.

Ví dụ khai báo phiếu nhập trong một manifest

```json
{
  "name": "Receipt", "label": "Phiếu nhập", "version": 1, "is_submittable": true,
  "fields": [
    {"name":"order_no","label":"Đơn hàng","field_type":"text","required":true},
    {"name":"line_no","label":"Dòng","field_type":"integer","required":true},
    {"name":"qty","label":"Số lượng","field_type":"integer","required":true},
    {"name":"price","label":"Đơn giá","field_type":"decimal","scale":2,"required":true},
    {"name":"amount","label":"Thành tiền","field_type":"decimal","scale":2,"read_only":true}
  ],
  "unique_together":[["order_no","line_no"]],
  "formulas":[{"target":"amount","left":"qty","operator":"multiply","right":"price"}],
  "business_rules":[
    {"when":[{"field":"qty","op":"lte","value":0}],"action":"reject","value":"Số lượng phải dương"},
    {"when":[{"field":"qty","op":"gte","value":100}],"action":"naming_series","value":"BULK-.####"}
  ]
}
```

Công thức dùng add, subtract hoặc multiply trên hai trường số bắt buộc. Kết quả là Decimal chỉ đọc, không cho nối tiếp nhiều công thức. Kiểm tra chính xác số thập phân và giới hạn scale sau tính. Khi lưu quyền, máy chủ tự ẩn kết quả nếu vai trò bị ẩn một trong hai đầu vào. Kiểm tra lại các vai trò có sẵn khi thêm công thức. Quy tắc reject chặn ghi khi toàn bộ điều kiện khớp. Mẫu cấp số khớp đầu tiên được áp dụng lúc tạo.

Để tạo Dynamic Link, tạo Select bắt buộc tên kind với các lựa chọn là DocType hợp lệ, ví dụ demo.Category và demo.Task. Tạo Link có target_doctype bằng @kind. Chọn bản ghi qua tìm kiếm để lưu UUID. Máy chủ kiểm tra quyền đọc, tổ chức và trạng thái đích khi ghi hoặc duyệt. Dynamic Link chỉ hỗ trợ trường ở cấp chứng từ và không dùng làm bộ lọc phòng ban.

## Lịch sử cấu trúc

Chọn Lịch sử cạnh DocType, mở một phiên bản và đối chiếu với cấu trúc hiện tại. Có thể tải JSON hoặc nạp phiên bản cũ làm bản nháp. Sau khi chọn Cập nhật cấu trúc, hệ thống dùng phiên bản hiện tại làm điều kiện ghi và tạo mục lịch sử mới. Các thay đổi không tương thích với dữ liệu đang có bị từ chối. Chức năng này không viết lại dữ liệu lịch sử.

## Controller và giao dịch

Đăng ký DocTypeController bằng DocumentService::with_controller trên cả API và worker dùng chung. Hook trước ghi nhận dữ liệu chỉ đọc và có thể trả lỗi. Không ghi dịch vụ ngoài trong hook này. Hook sau ghi đi qua outbox, có thể được gọi lại. Dùng bộ khóa tenant, event ID và phase để tránh tác dụng phụ trùng. Xem crates/engine/tests/controller_lifecycle.rs.

POST /api/document-batches yêu cầu Bearer và Idempotency-Key từ 1 đến 150 byte. Gửi mảng 1–32 đối tượng có app, doctype và data. Tất cả bản nháp cùng tổ chức, số thứ tự, khóa duy nhất, audit và outbox được lưu trong một giao dịch. Tham chiếu phải tồn tại trước giao dịch. Kết quả gồm ids theo thứ tự và replayed. Lặp lại cùng khóa và nội dung phải qua kiểm tra quyền hiện hành. Thay người gọi hoặc nội dung sẽ bị từ chối. Xem crates/engine/tests/atomic_drafts.rs.

Giao dịch này chỉ tạo nháp. Chưa bao gồm việc đồng thời duyệt phiếu, ghi kho và hạch toán. Khi triển khai cần áp dụng migration 0026 và 0027 trước, kiểm tra trên bản sao dữ liệu, sao lưu và kiểm tra khôi phục trước khi nâng cấp. Không chạy mã tùy ý từ metadata.
