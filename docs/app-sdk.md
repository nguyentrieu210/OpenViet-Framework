# Phát triển ứng dụng độc lập với OpenViet Framework

Một nhóm có thể quản lý app trong kho Git riêng, tạo biểu mẫu, bảng con, liên kết giữa các app và luồng duyệt. Framework dựng giao diện Workbench từ metadata. Client JavaScript đi kèm dùng được trong giao diện riêng hoặc tiến trình tích hợp qua HTTP.

## Cài công cụ

Dùng cùng một bản mã nguồn Framework có lệnh `ovf-cli app new` để build hai chương trình. Chỉ cần làm bước này một lần cho mỗi phiên bản SDK.

```sh
cargo build --locked --release -p ovf-engine -p ovf-server --bin ovf-cli --bin ovf-server
```

Đặt `ovf-cli` và `ovf-server` từ `target/release` trong cùng thư mục trên PATH. Trên Windows hai tệp có đuôi `.exe`. Chạy `ovf-cli app --help` để kiểm tra. Mở terminal ở thư mục làm việc riêng ngoài Framework. Không cần Cargo, Node hay cơ sở dữ liệu để tạo và thử metadata khi đã có hai chương trình.

## Tạo app và chạy thử

```sh
ovf-cli app new inventory --label "Kho" --doctype Product
cd inventory
ovf-cli app add-doctype . Warehouse --label "Kho hàng"
ovf-cli app lint .
ovf-cli app test .
ovf-cli app dev . --port 8080
```

Mở [danh sách app](http://127.0.0.1:8080/api/apps) hoặc [metadata sản phẩm](http://127.0.0.1:8080/api/doctypes/inventory/Product). Chế độ dev chỉ chạy API trên loopback. Có thể kết nối [Workbench](local-dev.md) riêng. Dừng bằng Ctrl+C rồi chạy lại để nạp sửa đổi. Mỗi lần chạy sử dụng bộ nhớ mới, bỏ qua DATABASE_URL, cấu hình tích hợp và khóa hệ thống. Muốn thử API có đăng nhập, xem phần client bên dưới.

| Tệp | Công dụng |
| --- | --- |
| `ovf.json` | ID app, nhãn, phiên bản số nguyên dương, mô tả tùy chọn và danh sách app phụ thuộc trực tiếp |
| `doctypes/Product.json` | Một DocType có `name` trùng tên tệp, gồm các trường, ràng buộc và workflow tùy chọn |
| `tests/basic.json` | Mảng ca kiểm thử dữ liệu hợp lệ và lỗi mong đợi |
| `reports/*.json` | Báo cáo tùy chọn theo mẫu [nghiệm thu khảo sát](survey-low-code-sdk.md) |
| `client.mjs` | Client cho ID app đã tạo, không cần cài thư viện ngoài |

Chạy `git init` ở thư mục này nếu muốn quản lý bằng Git. Giữ ID ổn định sau khi phát hành. ID và tên DocType bắt đầu bằng chữ cái ASCII, dài 1–100 ký tự, chỉ dùng chữ cái ASCII, số và dấu gạch dưới. `demo` và `custom` dành riêng cho hệ thống. Nếu bỏ `--doctype`, SDK tạo `Item`.

## Kết nối hai app

Trong thư mục cha của `inventory`, xuất Kho rồi tạo app Đơn hàng.

```sh
ovf-cli app build inventory --modules-dir ./modules
ovf-cli app new orders --label "Đơn hàng" --doctype Order
ovf-cli app add-doctype orders Line --label "Dòng hàng" --child
```

Đặt `"dependencies": ["inventory"]` trong `orders/ovf.json`. Thêm hai phần tử sau vào mảng `fields` của `orders/doctypes/Order.json`, giữ trường `title` sẵn có.

```json
[
  {"name":"product","label":"Sản phẩm","field_type":"link","target_doctype":"inventory.Product"},
  {"name":"lines","label":"Chi tiết","field_type":"table","child_doctype":"Line"}
]
```

Thêm `orders/tests/lines.json` để kiểm tra quy tắc bắt buộc nhập tiêu đề trên từng dòng.

```json
[
  {"doctype":"Order","data":{"title":"Đơn 1","lines":[{"title":"Hàng mẫu"}]}},
  {"doctype":"Order","data":{"title":"Đơn 2","lines":[{}]},"error":{"field":"lines[0].title","code":"required"}}
]
```

```sh
ovf-cli app lint orders --modules-dir ./modules
ovf-cli app test orders --modules-dir ./modules
ovf-cli app dev orders --modules-dir ./modules
```

`lint` kiểm tra cấu trúc app qua AppRegistry và báo cáo qua DocumentService. `test` còn kiểm tra từng ca với bộ xác thực dữ liệu thật. Nếu thiếu ca kiểm thử, lệnh test báo lỗi. Trường `error` yêu cầu khớp mã và đường dẫn trường. Kiểm tra bản ghi được liên kết, phân quyền và chuyển trạng thái cần chạy qua API.

Trong các lệnh trên, `--modules-dir` trỏ đến các app phụ thuộc đã build. Tránh đặt bản build của chính app đang phát triển ở đó vì ID trùng sẽ bị từ chối. Khi đã thử xong, dừng server và chạy:

```sh
ovf-cli app build orders --modules-dir ./modules
```

Server nạp `modules/*/app.json` theo thứ tự phụ thuộc khi khởi động với `OVF_MODULES_DIR` trỏ đến thư mục này. Chỉ nạp module nội bộ đã rà soát. Để build lại, tạo thư mục đầu ra mới cho cả bộ app. SDK không ghi đè dự án, DocType hay bản build có sẵn. `app.json` có thể dùng trực tiếp làm đầu vào cho `lint` bằng cách truyền thư mục chứa tệp. Không đặt chung với `ovf.json`.

Mỗi tệp JSON đầu vào và manifest sau khi ghép tối đa 256 KiB. Mỗi dự án hỗ trợ 256 tệp DocType, 128 tệp kiểm thử và 32 báo cáo. Các tệp JSON nằm trực tiếp trong thư mục tương ứng. Dùng số thập phân dạng chuỗi cho `decimal`. Xem [hợp đồng metadata](../specs/002-rust-framework-core/spec.md) và [workflow](../specs/008-workflow-and-automation/spec.md).

## Dùng client JavaScript

Ví dụ dưới đây chạy với Node 22+ trong thư mục `inventory`. Trước khi chạy `app dev`, tạo bí mật dùng một lần và token cục bộ trong cùng terminal. Ví dụ dùng Bash.

```sh
export OVF_SDK_SECRET="$(openssl rand -hex 32)"
tenant="$(node -p 'crypto.randomUUID()')"
OVF_AUTH_SECRET="$OVF_SDK_SECRET" ovf-cli mint-token "$tenant" developer admin 900
ovf-cli app dev .
```

Chuyển token 15 phút vào biến môi trường `OVF_TOKEN` ở terminal thử nghiệm, tránh ghi vào lịch sử lệnh hoặc Git. Lưu ví dụ thành `try.mjs` và chạy `node try.mjs`.

```js
import { connect } from './client.mjs';
const products = connect('http://127.0.0.1:8080', process.env.OVF_TOKEN)('Product');
const key = crypto.randomUUID();
const product = await products.create({ title: 'Sản phẩm mẫu' }, key);
const saved = await products.update(product.id, product.version, { title: 'Tên mới' });
console.log(await products.get(saved.id));
```

Giữ nguyên khóa khi thử lại cùng yêu cầu tạo. Dùng phiên bản mới nhất cho `update`, `submit`, `cancel` và `workflow`. Khi nhận HTTP 409, tải lại bản ghi trước khi xử lý thay đổi. Client cũng hỗ trợ `list({ limit: 10 })`. Trong môi trường thực, dùng HTTPS và token của người dùng đã đăng nhập. Mọi thao tác đều qua kiểm tra quyền trên server.

## Ký và phân phối

Dùng khóa RSA PKCS#8 PEM riêng của nhà phát hành, từ 2048 bit, đặt ngoài repo. Từ thư mục cha của `inventory`:

```sh
ovf-cli app package inventory --publisher my_team --license MIT --key /secure/publisher.pem --out inventory-1.ovpkg.json
```

Chọn giấy phép phù hợp với app của bạn. Lệnh trả về `payload_sha256` và tự xác minh chữ ký. Khi phát hành bản kế tiếp, tăng `version`, giữ gói trước và đưa digest của nó vào `--previous-digest`. Vẫn cần cấu hình khóa công khai tin cậy, chạy `ovf-server --check-marketplace` và để quản trị viên tổ chức chấp thuận theo [quy trình Marketplace](signed-marketplace.md). Tránh nạp cùng ID qua cả modules và Marketplace.

Gói SDK này chỉ mang quyền `metadata`. Mã client và các ca kiểm thử ở lại repo app. Báo cáo được sao chép khi build module nội bộ, cần lưu riêng qua `PUT /api/reports` cho từng tổ chức. Lệnh ký trả về số báo cáo đã loại ở `reports_excluded`. Với hook WASM hoặc gói có tính phí, dùng quy trình gói nâng cao trong tài liệu Marketplace. SDK không thực thi script máy chủ tùy ý, tự nâng cấp dữ liệu hay tự kích hoạt app.

## Kiểm thử công thức và lập kế hoạch nâng cấp

Trong tests/*.json, thêm thuộc tính computed để kiểm tra giá trị chuỗi thập phân do bộ tính Rust tạo ra. Ví dụ từ [ứng dụng mua hàng](../examples/procurement/tests/catalog.json) cộng 3 × 10,15 và 2 × 0,29 thành 31,03. Trường mong đợi phải là đích của công thức. Chế độ này áp dụng giá trị mặc định, tính và kiểm tra dữ liệu cục bộ. Các ca chỉ dùng data hoặc error vẫn duy trì kiểm tra cấu trúc như trước. Phải kiểm tra quyền, Link thực, trùng mã và giao dịch bằng API.

```sh
ovf-cli app test ./next
ovf-cli app plan ./next --from ./current
ovf-cli app build ./next --modules-dir ./release/modules
```

Chỉ chạy bước build sau khi đọc kết quả plan và giải quyết mọi mục blockers. Cả hai đầu vào có thể là thư mục nguồn hoặc module đã build. Thêm --modules-dir nếu cần phụ thuộc. Khi thay đổi không thuộc diện tự động, plan trả mã lỗi và write_floor_delta bằng null. Đổi thứ tự trường, đổi quyền cú pháp trường, thay đổi bảng con hoặc thêm liên kết đều cần xem lại. Lệnh này chỉ so sánh manifest. Không tự chuyển dữ liệu hoặc ghi cài đặt.

Đối với bản nâng tương thích, kiểm tra dữ liệu và quyền, chuẩn bị bản sao lưu, chạy máy chủ mới và kiểm tra /api/ready. Kết hợp write_floor_delta với giới hạn hiện tại và giữ các thiết lập khác khi cài bản mới. Tránh cho máy cũ nhận yêu cầu ghi. Chạy chuyển bản nháp và kiểm tra lại theo [quy trình nâng cấp](nghiem-thu-mo-rong-v16.md). Bản ghi đã duyệt giữ nguyên phiên bản.

## SDK nhiều máy chủ

Ứng dụng mới có thể gọi `connect([originA, originB], token)("Order")`. Chỉ cấu hình các địa chỉ do người vận hành tin cậy, cùng tenant, cùng ứng dụng, dùng chung PostgreSQL, cùng cơ chế xác thực và cùng kho tệp. Tối đa bốn địa chỉ. Dùng HTTPS ngoài loopback. Địa chỉ do người dùng nhập không phù hợp vì mỗi máy chủ nhận cùng bearer token.

SDK thử từng máy một cho GET và tạo chứng từ có khóa idempotency khi lỗi kết nối, quá thời gian 5 giây hoặc HTTP 502, 503, 504. Máy vừa thành công được ưu tiên trong các yêu cầu sau. Giữ khóa do bên gọi tạo để có thể đối soát khi mọi máy đều lỗi. Không thử lại tự động PATCH, xóa, hành động workflow, sửa đổi, submit hoặc cancel. Đọc lại lịch sử và phiên bản trước khi xử lý phản hồi thất lạc. Một địa chỉ duy nhất giữ hành vi cũ.

Máy chủ có /api/health và /api/ready riêng. Bộ cân bằng tải chỉ nên gửi yêu cầu đến máy đáp ứng /api/ready bằng 200. Chặn truy cập bên ngoài vào đầu kiểm tra khi cấu hình cổng vào và đặt tần suất dưới ngưỡng giới hạn truy cập. Hệ thống tự chuyển máy trong client sinh mới. Workbench vẫn dùng một origin và cần bộ cân bằng tải của hệ thống triển khai.
