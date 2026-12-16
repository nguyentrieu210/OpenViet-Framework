# Cài ERP, GIS, CAD và 3D trong App Manager

Trong Workbench, vào khu quản trị (`/admin`), mở **Quản trị nền tảng → Ứng dụng & Nâng cấp** để cài trực tiếp tại App Manager. Màn hình Quản lý ứng dụng dùng cùng thao tác và trạng thái.

Quản trị viên vào **Quản lý ứng dụng** (`/marketplace`), chọn tổ chức, kiểm tra thông tin gói và nhấn **Cài ứng dụng**. Khi thấy **Mở ERP** hoặc **Mở GIS**, người dùng có thể mở ứng dụng tại `/apps`. Với GIS mới, quản trị viên chọn **Khởi tạo GIS**, đăng nhập OpenViet ID và xác nhận đúng tài khoản sở hữu tổ chức trước. Yêu cầu hết hạn sau 180 giây. Nếu sai tài khoản, quay lại và cấp yêu cầu mới.

**Tắt ứng dụng** dừng các dịch vụ của bản cài đó và giữ ổ dữ liệu. **Bật ứng dụng** dùng lại dữ liệu. Mỗi cặp tổ chức và ứng dụng có riêng một dự án Compose. ERP và GIS có cơ sở dữ liệu và ổ tệp riêng. Quyền trong từng sản phẩm vẫn do sản phẩm và OpenViet ID kiểm tra. Việc cài ứng dụng không tự đồng bộ người dùng hay cấp quyền nghiệp vụ.

## CAD, GIS và 3D

GIS quản lý lớp bản đồ, hệ tọa độ và dự án. CAD mở trình thiết kế OpenVietCAD. 3D cho phép xoay, thu phóng, xem từ trên và xem lưới tam giác của mô hình cục bộ. Tệp PLY có thể là đám mây điểm. STL và OBJ dùng hình học, không tải vật liệu ngoài. Dung lượng tối đa 64 MiB mỗi tệp. Trình xem giả định trục Z hướng lên, không tự chuyển đổi hệ tọa độ. Ảnh trực giao từ flycam thuộc GIS. Có thể mở kết quả dựng hình PLY trong 3D. Hai ứng dụng này không xử lý bộ ảnh gốc hoặc tự đồng bộ dự án.

Khi triển khai CAD trong Framework, dùng ảnh web tạo bằng `deploy/service-apps/Dockerfile.cad` cùng cấu hình cổng vào sinh từ `scripts/service-apps.mjs` với `frameworkOrigin` đúng tên miền. Trang `/__ovf/workspace` chỉ chấp nhận khung cha đã cấu hình. CAD báo đã kết nối, nhận trạng thái hiển thị và chuyển Ctrl + K cho Framework. Tệp bản vẽ và phiên đăng nhập không đi qua kênh này. Chuyển ứng dụng giữ nguyên khung vẽ trong phiên hiện tại. Hãy lưu bản vẽ trước khi tải lại trang. Với bản CAD cũ, chọn **Mở riêng** nếu không kết nối được.

CAD và 3D là hai dịch vụ web tùy chọn. Với mỗi ứng dụng cần dùng, thêm thông tin phiên bản và digest ảnh web vào releases, rồi thêm địa chỉ và cổng riêng vào mục của từng tổ chức cần sử dụng. Có thể bỏ một hoặc cả hai ứng dụng. Giữ nguyên các mục ERP và GIS hiện có.

    "openviet_cad": {"version":1, "web":"<cad-web-digest>"},
    "openviet_3d": {"version":1, "web":"<3d-web-digest>"}

    "openviet_cad": {"origin":"https://cad.example.org", "port":29404},
    "openviet_3d": {"origin":"https://3d.example.org", "port":29405}

Tạo ảnh trên Linux amd64. CAD được biên dịch riêng từ [OpenVietCAD](https://github.com/nguyentrieu210/OpenVietCAD/tree/3e738a2447d0cccf196f3b0f81823cd6a3e1d62d), dùng giao diện WebAssembly tại đường dẫn gốc, đổi tiêu đề và bỏ trình tải phân tích lưu lượng ngoài. Giữ tệp giấy phép, thông báo bên thứ ba, mã nguồn tương ứng và hướng dẫn dựng khi phân phối. 3D dùng Three.js với giấy phép MIT.

**Dành origin riêng cho CAD.** Ảnh cũ từ bản ghim `3e738a2` có thể xóa cache khác trên cùng origin. Khi dựng lại, Dockerfile xác minh SHA-256 trước khi bổ sung giới hạn phạm vi cho đúng worker cũ, rồi gắn phiên bản cache theo nội dung gói. Với mã CAD đã tách cache, Dockerfile chỉ gắn phiên bản. Các cache cũ chưa xác định được chủ sở hữu được giữ nguyên.

    git clone https://github.com/nguyentrieu210/OpenVietCAD.git ../OpenVietCAD
    git -C ../OpenVietCAD checkout --detach 3e738a2447d0cccf196f3b0f81823cd6a3e1d62d
    docker build -f deploy/service-apps/Dockerfile.cad -t openviet-cad:local ../OpenVietCAD
    docker build -t openviet-3d:local deploy/service-apps/viewer
    docker image inspect --format '{{.Id}}' openviet-cad:local openviet-3d:local

Cả hai dịch vụ chỉ cung cấp tệp tĩnh. Bảo vệ tên miền riêng bằng proxy xác thực OpenViet ID theo tổ chức trước khi mở cổng. Chúng không nhận token của Framework. Việc dừng dịch vụ không xóa bản sao đã lưu trong trình duyệt. Dùng [GIS Workbench của Framework](gis-workbench.md) để dựng ảnh web cho GIS. Giữ riêng ảnh proxy của GIS Server.

## Giới hạn tài khoản khởi tạo GIS

Trong cấu hình riêng của tổ chức, đặt `openviet_gis.ownerIdentityKey` bằng `identity_key` của chủ sở hữu đã xác minh trong Framework. Kiểm tra lại tư cách chủ sở hữu và vai trò quản trị đang hoạt động trước khi cấp yêu cầu. Giữ giá trị này ngoài Git và gói web. Nếu bật giới hạn, tài khoản GIS phải đang hoạt động và có đúng một liên kết đã xác minh email từ issuer đã cấu hình. Máy chủ đối chiếu cặp issuer và subject với khóa chủ sở hữu. Yêu cầu một lần và bước xác nhận tài khoản vẫn bắt buộc. Giới hạn này chỉ áp dụng khi khởi tạo. Cổng truy cập và GIS phải kiểm tra thành viên và quyền cho các phiên tiếp theo.

## Chuẩn bị máy chủ một lần

Dùng Linux, Node 22, Docker Compose v2 có `--wait`, một tiến trình API Framework và một tiến trình điều phối trên cùng máy. Dùng PostgreSQL cho Framework khi triển khai thật. Không gắn Docker socket, thư mục private hay khóa của GIS vào API Framework. Chỉ triển khai ở máy chủ mới hoặc đã chuẩn bị phương án gộp kho gói. Overlay bên dưới thay đường dẫn kho gói và danh sách khóa tin cậy. Với kho hiện hữu, giữ gói cũ và hợp nhất các khóa công khai được phép trong thư mục public trước khi áp dụng, giữ openviet_site ở vị trí đầu tiên.

1. Lấy UUID tổ chức từ Framework. Dành tên miền HTTPS, cổng loopback và client OIDC cho từng bản cài. Giới hạn quyền vào đúng tổ chức ở IdP và proxy, kể cả khi truy cập URL trực tiếp. ERP dùng client công khai PKCE, scope `openid profile email ovf_tenant`, audience bằng client ID, tenant và vai trò đúng trong token. GIS dùng client bí mật với callback `/api/v1/auth/callback/rauthy` trên origin GIS. Kiểm tra đăng nhập và từ chối người ngoài tổ chức trước khi mở truy cập.
2. Chuẩn bị ảnh API và web cùng bản phát hành của từng sản phẩm. ERP dùng PostgreSQL 17, GIS dùng ảnh PostgreSQL 18/PostGIS kèm khởi tạo vai trò runtime của OpenVietGIS. Dùng digest bất biến `registry/path@sha256:…` hoặc ID ảnh nạp sẵn `sha256:…` với đủ 64 ký tự hex. Bảo đảm máy chủ được phép lấy ảnh. Chỉ dùng ảnh đã duyệt.
3. Tạo tệp riêng ngoài repo, quyền 0600. Thay toàn bộ giá trị ví dụ, dùng các endpoint thật từ nhà cung cấp danh tính. Thêm một phần tử tenants cho mỗi tổ chức.

```json
{
  "oidc": {
    "issuer":"https://id.example.org/auth/v1",
    "authorize":"https://id.example.org/auth/v1/oidc/authorize",
    "token":"https://id.example.org/auth/v1/oidc/token",
    "jwks":"https://id.example.org/auth/v1/oidc/certs"
  },
  "releases": {
    "openviet_erp":{"version":1,"api":"<erp-api>","web":"<erp-web>","postgres":"<pg17>"},
    "openviet_gis":{"version":1,"api":"<gis-api>","web":"<gis-workbench-web>","webRole":"workbench","postgres":"<gis-postgis>"}
  },
  "tenants":[{
    "id":"11111111-1111-4111-8111-111111111111","name":"Tổ chức thử nghiệm",
    "openviet_erp":{"client":"openviet-erp","port":29401,"origin":"https://erp.example.org"},
    "openviet_gis":{"client":"openvietgis","port":29402,"setupPort":29403,"origin":"https://gis.example.org","secret":"<client-secret>"}
  }]
}
```

**Chọn ảnh GIS trước khi ký.** Với bản cài mới, `openviet_gis` yêu cầu `webRole: "workbench"` và ảnh web có trang HTML tải ứng dụng tại `/`. Ảnh `web` của [OpenVietGIS backend 42d8cb2](https://github.com/nguyentrieu210/OpenVietGis/blob/42d8cb201271a98587d03a38dd2e67d5a0589c30/infra/prod/nginx.conf#L69-L71) trả 404 tại đó. Dùng ảnh proxy này cho [openviet_gis_server](cloud-gis-server.md), có thể ghi rõ `webRole: "api-proxy"`. Khi cài cả hai, dùng hai digest web khác nhau.

Vai trò do người vận hành xác nhận theo bản phát hành đã kiểm thử. Lệnh `prepare` kiểm tra khai báo và ký kèm thông tin này, không tải ảnh để kiểm tra nội dung. Bộ điều phối vẫn kiểm tra phản hồi thực tế trước khi báo sẵn sàng. Cấu hình cũ đã ký vẫn đọc được mà không cần thêm trường. Không sửa trực tiếp cấu hình đã ký.

Từ thư mục gốc của bản Framework đã kiểm duyệt, dùng root để chuẩn bị ở đường dẫn mới. Các lệnh sau giả định UID/GID 10001 của API được dành riêng và không bị remap. Cấu hình `deploy/prod/.env` theo hướng dẫn triển khai, đặt OVF_IMAGE_TAG trỏ tới ảnh Framework có tính năng này.

```sh
export OVF_SERVICE_ROOT=/srv/ovf-apps
node scripts/service-apps.mjs prepare "$OVF_SERVICE_ROOT" /etc/ovf/site.json
node scripts/service-apps.mjs check "$OVF_SERVICE_ROOT"
docker compose --env-file deploy/prod/.env -f deploy/prod/compose.ghcr.yaml \
  -f deploy/service-apps/compose.service-apps.yaml up -d
```

Giữ nguyên đường dẫn, khóa ký, cấu hình và ổ dữ liệu. Sao lưu mã hóa trước khi thay đổi. Không chạy lại prepare để nâng cấp. Phiên bản này hỗ trợ cài mới, dừng và bật lại. Nâng phiên bản dịch vụ, chuyển dữ liệu từ hệ thống cũ và khôi phục schema cần quy trình riêng.

## Vận hành

Chạy thường trực hai lệnh bằng trình quản lý dịch vụ trên máy chủ, tự khởi động lại khi lỗi.

- `node scripts/service-apps.mjs run /srv/ovf-apps` chạy với quyền Docker và quyền đọc private. Dùng cùng tài khoản đã chuẩn bị cấu hình.
- `node deploy/service-apps/gis-setup.mjs /srv/ovf-apps` chạy bằng tài khoản riêng không có quyền Docker, được đọc setup và desired qua nhóm 10001. Không cấp quyền ghi. Dùng đường dẫn Node và mã nguồn chỉ quản trị viên máy chủ có thể sửa.
- Trên máy staging riêng cho một tổ chức, có thể chạy thêm `node deploy/service-apps/gis-copilot.mjs STATUS_DIR TENANT GIS_DIGEST GIS_WEB_PORT GIS_ORIGIN ISSUER BINARY`. Lấy mã tổ chức, digest và origin từ binding công khai đã kiểm duyệt. Dùng đúng cổng web GIS trên loopback và issuer có đuôi `/auth/v1/`. Bản thử dùng binary `openvietgis-mcp-rust` từ OpenVietGis `fbdd38e`. Kiểm tra SHA-256 trước khi cài. Tài khoản riêng chỉ cần đọc thư mục status và chạy binary do quản trị viên cài. Dùng systemd để dừng cả nhóm tiến trình. Dành riêng cổng loopback 8019 và 9188, tránh dùng chung máy với một bản GIS khác dùng hai cổng này.
- Trên origin GIS, chuyển đường dẫn chính xác `/.well-known/oauth-protected-resource/mcp`, `/mcp` và các đường dẫn `/ai-copilot/` đến cùng tiến trình ở 9188. Giữ Host kèm cổng, Origin và các header kiểm tra phiên. Tắt ghi log yêu cầu, giới hạn tần suất và kích thước. Tiến trình chỉ chạy khi trạng thái GIS là ready, ngắt khi đổi revision hoặc trạng thái quá 45 giây. Cấu hình thử dành cho trình duyệt GIS. Chưa cấp OAuth cho ứng dụng ngoài, chưa cấp khóa mô hình và chưa bật bộ công cụ mở rộng.

Kiểm tra mẫu `Caddyfile.apps` được tạo trong thư mục site. Gộp các route vào proxy TLS chạy trên host, áp dụng chính sách truy cập của tổ chức. Chỉ chuyển đúng `/__ovf/setup` trên origin GIS đến cổng setup. Giữ nguyên cookie, Origin và fragment qua bước đăng nhập trên trình duyệt. Không ghi token hoặc cookie vào log.

Framework kiểm tra gói có chữ ký, quyền quản trị, tổ chức và phiên bản. API phát trạng thái mong muốn định kỳ 4 giây. Trình điều phối chỉ chạy ảnh khai báo sẵn. Khi API ngừng gia hạn quá 40 giây, trình điều phối đang chạy sẽ dừng dịch vụ trong vòng kiểm tra tiếp theo. Nếu trình điều phối bị dừng, container có thể vẫn chạy. Giám sát cả hai tiến trình và chặn truy cập trực tiếp ở proxy khi cần thu hồi ngay. Khi kết quả kiểm tra quá 45 giây hoặc sai lần kích hoạt, Framework ẩn liên kết mở ứng dụng. Trạng thái sẵn sàng dựa trên web và API nội bộ, không xác nhận DNS, TLS hay đăng nhập bên ngoài.

Trước khi phát hành, thử riêng ERP, riêng GIS, cả hai và một tổ chức khác. Kiểm tra đăng nhập, chủ sở hữu GIS, quyền từ chối, tạo dữ liệu thử, tắt từng app, bật lại và đối chiếu dữ liệu. Khi cần ngừng triển khai, tắt ứng dụng trong App Manager, chờ báo đã dừng rồi mới tắt trình điều phối. Giữ nguyên ổ dữ liệu.

## Kho lưu trữ và máy chủ phát ảnh

Xem [cấu hình nhiều kho và cài riêng OpenViet GIS Server](cloud-gis-server.md) để dùng máy chủ phát ảnh độc lập với OpenViet GIS Workbench.
