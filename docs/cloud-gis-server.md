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

Ở tên miền maps, chuyển đúng ba đường dẫn /, /__ovf/setup và /__ovf/publish đến trình hỗ trợ gis-setup.mjs. Chuyển API đến web proxy. Xem Caddyfile.apps do prepare tạo. Chỉ cho phép tổ chức đã cấu hình truy cập ở proxy và nhà cung cấp danh tính. Không mở trực tiếp cổng nội bộ. Giữ client, chữ ký và dữ liệu cũ khi bổ sung dịch vụ cho site hiện có. Không chạy prepare đè lên cấu hình cũ.

1. Quản trị viên vào App Manager, cài OpenViet GIS Server rồi xác nhận chủ sở hữu qua OpenViet ID. Tạo dự án ở màn hình máy chủ. Quyền dự án do GIS quản lý.
2. Vào Cloud, chọn Xuất bản bản đồ cho ảnh .tif hoặc .tiff. Cho phép mở cửa sổ từ Framework. Trình duyệt chuyển bản sao ảnh cho đúng cửa sổ và origin đã cấu hình. Phiên Framework và GIS tách riêng. Nếu đăng nhập làm mất liên kết cửa sổ, mở lại từ Cloud.
3. Chọn dự án và RGB hoặc một kênh, xác nhận xuất bản. GIS kiểm tra quyền, hạn mức, nội dung và hệ tọa độ của ảnh. GIS tạo lớp riêng. Thu hồi quyền đọc phiếu gốc không tự thu hồi lớp GIS. Đường dẫn XYZ PNG yêu cầu quyền đọc dự án.
4. Trang GIS Server cũng nhận GeoTIFF trực tiếp tới 64 MiB, chịu thêm hạn mức pixel, bộ xử lý và proxy. Luồng này chưa hỗ trợ chuyển ảnh hàng GB từ Framework hoặc tự ghép ảnh thô.
5. Tắt GIS Server qua App Manager để dừng dịch vụ. Kiểm tra biên nhận đã dừng và sao lưu riêng cơ sở dữ liệu GIS cùng ổ dữ liệu trước khi thay đổi hạ tầng.
