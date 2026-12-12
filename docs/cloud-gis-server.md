# OpenVietCloud và OpenViet GIS Server

## Thêm kho lưu trữ

Giữ cấu hình kho chính hiện hành bằng OVF_BLOB_DIR hoặc OVF_S3_ENDPOINT cùng các biến S3 cũ. Đặt OVF_CLOUD_PROVIDERS_FILE trỏ đến tệp JSON chỉ đọc trong API Framework. Ví dụ cho một tổ chức có ổ mạng và kho ảnh S3

```json
{
  "providers": [
    {
      "id": "nas",
      "label": "NAS nội bộ",
      "tenants": ["11111111-1111-4111-8111-111111111111"],
      "storage": {"type": "local", "root": "/mnt/cloud/nas"}
    },
    {
      "id": "aerial",
      "label": "Ảnh khảo sát",
      "tenants": ["11111111-1111-4111-8111-111111111111"],
      "storage": {
        "type": "s3", "endpoint": "https://storage.example.org",
        "bucket": "survey", "region": "us-east-1",
        "access_key_env": "SURVEY_ACCESS_KEY", "secret_key_env": "SURVEY_SECRET_KEY"
      }
    }
  ],
  "defaults": [
    {"tenant": "11111111-1111-4111-8111-111111111111", "app": "*", "provider": "nas"},
    {"tenant": "11111111-1111-4111-8111-111111111111", "app": "demo", "provider": "aerial"}
  ]
}
```

- Mỗi kho phải có thư mục hoặc bucket dành riêng cho Framework. Tiến trình đối soát có thể xóa tệp không có bản ghi. Cấp quyền đọc, ghi, liệt kê và xóa trong vùng này. Với NAS, bảo đảm hệ điều hành gắn ổ trước khi khởi động API và hỗ trợ đổi tên nguyên tử. Giám sát mất kết nối ổ mạng.
- S3 dùng HTTPS, SigV4 và địa chỉ theo đường dẫn bucket. Cấu hình riêng từng endpoint MinIO, S3 hoặc R2 và truyền khóa qua môi trường máy chủ. Google Drive, OneDrive và WebDAV chỉ dùng qua ổ gắn tương thích hoặc cổng S3 do đơn vị vận hành quản lý. Chưa có đăng nhập OAuth trực tiếp cho các kho đó.
- Nạp cùng cấu hình ở mọi bản API và worker rồi khởi động lại. Mã kho gồm 1–32 chữ thường ASCII, số hoặc dấu gạch ngang. Giữ nguyên mã kho và đích lưu trữ cho tới khi đã chuyển và đối chiếu toàn bộ dữ liệu, kể cả bản sao lưu. Khi phục hồi cần khai báo lại đúng các mã và quyền tổ chức. Bản cũ chưa hiểu khóa có tiền tố nên cần sao lưu trước nâng cấp.
- Mở OpenVietCloud, chọn Tải lên, chọn phiếu rồi chọn kho. API GET /api/cloud/providers chỉ trả danh sách đã cấp cho tổ chức. Khi tải lên, header x-cloud-provider có ưu tiên cao hơn mặc định theo ứng dụng, sau đó là mặc định tổ chức và cuối cùng là primary. Kho chính luôn có sẵn. Mặc định là lựa chọn ban đầu, không phải chính sách bắt buộc lưu tại một vị trí.
- Mỗi tệp vẫn gắn với phiếu, tối đa 5 MiB. Không tự chuyển dữ liệu khi đổi mặc định. Giữ quyền đọc, sửa phiếu và quy trình kiểm tra bản sao lưu.

## Cài GIS Server riêng

Dùng quy trình [ký gói và chạy bộ điều phối](service-apps.md). Cấu hình sau chỉ cần GIS Server. Thay ba chuỗi minh họa bằng digest bất biến, dùng API Rust có ovg-raster-worker, web proxy API và PostGIS tương thích cùng bản phát hành OpenVietGis. Đối chiếu hợp đồng tại 19284f1. Mỗi dịch vụ có tên miền, cổng, client OIDC, bí mật và bộ ổ đĩa riêng.

```json
{
  "frameworkOrigin": "https://framework.example.org",
  "oidc": {
    "issuer": "https://id.example.org/auth/v1/",
    "authorize": "https://id.example.org/auth/v1/oidc/authorize",
    "token": "https://id.example.org/auth/v1/oidc/token",
    "jwks": "https://id.example.org/auth/v1/oidc/certs"
  },
  "releases": {
    "openviet_gis_server": {
      "version": 1, "api": "<api-digest>", "web": "<proxy-digest>", "postgres": "<postgis-digest>"
    }
  },
  "tenants": [{
    "id": "11111111-1111-4111-8111-111111111111", "name": "Khảo sát",
    "openviet_gis_server": {
      "port": 29406, "setupPort": 29407, "origin": "https://maps.example.org",
      "client": "gis-server", "secret": "<replace-with-oidc-client-secret>"
    }
  }]
}
```

Ở tên miền maps, chuyển đúng ba đường dẫn /, /__ovf/setup và /__ovf/publish đến trình hỗ trợ gis-setup.mjs. Chuyển thêm /__ovf/multipart.mjs đến cùng trình hỗ trợ khi bật kho ảnh thử nghiệm. Chuyển API đến web proxy. Xem Caddyfile.apps do prepare tạo. Chỉ cho phép tổ chức đã cấu hình truy cập ở proxy và nhà cung cấp danh tính. Không mở trực tiếp cổng nội bộ. Giữ client, chữ ký và dữ liệu cũ khi bổ sung dịch vụ cho site hiện có. Không chạy prepare đè lên cấu hình cũ.

1. Quản trị viên vào App Manager, cài OpenViet GIS Server rồi xác nhận chủ sở hữu qua OpenViet ID. Tạo dự án ở màn hình máy chủ. Quyền dự án do GIS quản lý.
2. Vào Cloud, chọn Xuất bản bản đồ cho ảnh .tif hoặc .tiff. Cho phép mở cửa sổ từ Framework. Trình duyệt chuyển bản sao ảnh cho đúng cửa sổ và origin đã cấu hình. Phiên Framework và GIS tách riêng. Nếu đăng nhập làm mất liên kết cửa sổ, mở lại từ Cloud.
3. Chọn dự án và RGB hoặc một kênh, xác nhận xuất bản. GIS kiểm tra quyền, hạn mức, nội dung và hệ tọa độ của ảnh. GIS tạo lớp riêng. Thu hồi quyền đọc phiếu gốc không tự thu hồi lớp GIS. Đường dẫn XYZ PNG yêu cầu quyền đọc dự án.
4. Trang GIS Server cũng nhận GeoTIFF trực tiếp tới 64 MiB, chịu thêm hạn mức pixel, bộ xử lý và proxy. Với ảnh lớn, dùng quy trình tải phân đoạn bên dưới. Đầu vào là ảnh đã ghép và gắn tọa độ.
5. Tắt GIS Server qua App Manager để dừng dịch vụ. Kiểm tra biên nhận đã dừng và sao lưu riêng cơ sở dữ liệu GIS cùng ổ dữ liệu trước khi thay đổi hạ tầng.

## Kho ảnh flycam và WebP trong môi trường QA

OpenVietGIS SPEC 103 chỉ cho phép tải phân đoạn và xuất bản từ kho đối tượng trong môi trường thử nghiệm. Dùng một bản GIS Server QA riêng với bucket và tài khoản riêng. Không thay môi trường của máy chủ production. Cấu hình này chỉ dùng cho ứng dụng openviet_gis_server và không đổi kho tệp phiếu.

Trong tệp site.json riêng tư của bộ điều phối, đặt trường environment cấp gốc thành "qa". Thêm trường multipart sau đây vào cấu hình openviet_gis_server của tổ chức, bên cạnh port, setupPort, origin, client và secret.

```json
{
  "multipart": {
    "endpoint": "https://objects.example.org",
    "region": "us-east-1",
    "bucket": "survey-qa",
    "accessKeyId": "<private-access-key-id>",
    "secretAccessKey": "<private-secret-access-key>"
  }
}
```

- Cất site.json ngoài mã nguồn, chỉ cho quản trị viên hạ tầng đọc. Dùng endpoint HTTPS dạng path-style có thể truy cập từ máy chủ và trình duyệt. Tài khoản kho cần quyền multipart, đọc theo dải byte, xác minh và dọn dữ liệu trong phạm vi bucket thử. CORS của bucket chỉ cho phép origin GIS gửi PUT với x-amz-checksum-sha256 và Content-Type. Không ghi query của URL ký vào log.
- Dùng API GIS và worker đã hỗ trợ SPEC 103, các migration 0078–0081 và kho S3 đã qua kiểm tra tương thích s3_qa. Sau khi khởi tạo tổ chức, quản trị viên cơ sở dữ liệu cấp hạn mức trong transfers.cloud_quotas bằng đúng organization_id của GIS. Không dùng UUID tổ chức Framework thay thế. Chọn hạn mức theo dung lượng lưu trữ thực. Nếu thiếu hạn mức hoặc quyền chỉnh sửa dự án, giao diện không cho tải.
- Phiên tồn tại tối đa 24 giờ. Cấu hình quy tắc dọn multipart chưa hoàn tất sau thời hạn này. Nếu API chưa xác nhận kết quả ở kho, kiểm tra trạng thái phiên trước khi tạo giao dịch khác.

### Cách dùng

1. Mở OpenVietCloud, chọn Tải ảnh flycam và chọn tệp GeoTIFF hoặc BigTIFF. Cũng có thể vào Kho ảnh GIS và chọn tệp ở đó. Phải có GIS Server đã cài và sẵn sàng. Tệp lớn lưu trong kho của dự án GIS, không tạo bản sao đính kèm phiếu.
2. Chọn dự án rồi tải vào kho. Trình duyệt kiểm tra SHA-256 theo từng phần 16 MiB, gửi thẳng đến kho bằng URL ký hạn ngắn. Tệp tối đa 64 GiB gồm 4.096 phần. Trình duyệt đọc toàn bộ tệp theo từng phần để lập danh sách mã kiểm trước khi truyền.
3. Khi mất kết nối, chọn Tiếp tục ở phiên cũ rồi chọn lại đúng tệp. Trình duyệt kiểm tra lại mã từng phần. Các phần đã xác nhận trên trình duyệt này được bỏ qua. Nếu đã xóa dữ liệu trình duyệt hoặc đổi máy, có thể phải gửi lại các phần. Chọn Hủy phiên để yêu cầu kho giải phóng dung lượng.
4. Sau khi trạng thái là Đã lưu, chọn RGB hoặc một kênh rồi nhấn Xuất bản. Với ảnh trên 64 MiB, chuẩn bị các mức thu nhỏ nội bộ. Worker đọc từng vùng của phiên bản gốc và chọn mức phù hợp. Lớp RGB cần mức tối đa 4.194.304 pixel, một kênh tối đa 12.582.912 pixel. GIS có thể từ chối ảnh thiếu mức phù hợp hoặc vượt ngân sách xử lý.
5. GIS giữ ảnh gốc và lưu các ô ảnh WebP không mất dữ liệu trong gói PMTiles riêng tư. Trình quản lý hiển thị đường dẫn XYZ .webp và TileJSON khi danh mục đã xác nhận WebP. GIS vẫn giữ lớp PNG dự phòng. Nếu chưa xác nhận được gói, kiểm tra danh mục trước khi thử lại. Các lớp cũ không tự chuyển đổi.

### Kiểm tra dung lượng

Chạy `node scripts/multipart-volume.mjs 32` để truyền 32 GiB dữ liệu tạo tại chỗ qua HTTP loopback, ngắt sau một nửa, tiếp tục và kiểm tra checksum phía nhận. Bài kiểm tra không ghi tệp lớn xuống đĩa, không gọi bucket bên ngoài và không thay cho nghiệm thu nhà cung cấp S3.
