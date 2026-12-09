# Triển khai Production / Staging (OpenViet Framework)

Hai cấu hình dùng PostgreSQL 17 với role ứng dụng NOBYPASSRLS, Valkey 8, MinIO và Caddy HTTPS:

- `compose.ghcr.yaml` dùng image đã được build và xuất bản lên GHCR. Operator phải chọn rõ `OVF_IMAGE_TAG` đã được review; cấu hình không tự quay về một bản cũ.
- `compose.yaml` build API và Web từ mã nguồn tại checkout hiện tại.
- `compose.marketplace.yaml` là overlay tùy chọn để gắn gói ứng dụng và publisher trust chỉ đọc vào API.

## Triển khai bằng image đã xuất bản

```sh
cd deploy/prod
cp -n .env.example .env
chmod 600 .env
# Sửa mật khẩu, OIDC, OVF_SITE_ADDRESS và chọn OVF_IMAGE_TAG đã có trên GHCR.
docker compose --env-file .env -f compose.ghcr.yaml --profile backup config --quiet
docker compose --env-file .env -f compose.ghcr.yaml --profile backup up -d
```

`OVF_IMAGE_TAG` có thể là release đã được phê duyệt hoặc `sha-<commit đầy đủ>` do pipeline main xuất bản. PR nâng cấp này không tự phát hành tag/image `v1.3.0`. Cùng một tag được dùng cho API và Web; để trống sẽ làm lệnh Compose thất bại ngay. File `.env` hiện có giữ nguyên lựa chọn của operator. Cấu hình build từ source không yêu cầu tag này.

## Quota dữ liệu và archive

Cả hai stack truyền đầy đủ các biến sau vào API. Giá trị số dùng số nguyên thập phân, không thêm hậu tố MiB/GiB. Compose dùng các mặc định tương ứng với runtime khi biến chưa đặt hoặc để trống.

| Biến | Mặc định |
| --- | ---: |
| `OVF_DATA_MAX_ROWS` | 5000000 |
| `OVF_DATA_MAX_UPLOAD_BYTES` | 536870912 |
| `OVF_DATA_MAX_SNAPSHOT_BYTES` | 1073741824 |
| `OVF_DATA_MAX_ARTIFACT_BYTES` | 536870912 |
| `OVF_DATA_MAX_TENANT_BYTES` | 2147483648 |
| `OVF_DATA_MAX_GROUPS` | 250000 |
| `OVF_DATA_XLSX_COMPRESSED_BYTES` | 16777216 |
| `OVF_DATA_XLSX_EXPANDED_BYTES` | 134217728 |
| `OVF_DATA_RETENTION_HOURS` | 24 |
| `OVF_ARCHIVE_MAX_BYTES` | 10737418240 |

Giới hạn artifact áp dụng cho tổng CSV, lỗi và dữ liệu kết quả phân trang của một tác vụ. Retention cho phép 1–720 giờ. Đặt `OVF_OUTBOX_WORKER=1` để chạy tác vụ nền; quota vẫn được kiểm tra trên máy chủ. Xem [large-data-operations.md](../../docs/large-data-operations.md) và [large-backups.md](../../docs/large-backups.md) để chọn giới hạn phù hợp với dung lượng triển khai.

## Gói Marketplace và publisher trust

Mặc định `OVF_MARKETPLACE_DIR` trống nên catalog không tải gói do operator cung cấp. Khi dùng overlay, chuẩn bị một thư mục trên host với hai đường dẫn:

- `/opt/openviet/marketplace/packages/`: chỉ chứa các file envelope JSON đã ký, ví dụ `notes-1.ovpkg.json`. Giữ các phiên bản trước trong chuỗi nâng cấp.
- `/opt/openviet/marketplace/publishers.json`: danh sách publisher đã được operator xác minh, chỉ chứa khóa công khai và capability allowlist.

Schema của mỗi phần tử trong danh sách trust là:

```json
[
  {
    "id": "publisher-id",
    "public_key_pem": "-----BEGIN PUBLIC KEY-----\n<verified RSA SPKI public key>\n-----END PUBLIC KEY-----\n",
    "capabilities": ["metadata"]
  }
]
```

Thay nội dung minh họa bằng khóa công khai thật và chỉ cấp capability cần thiết. Khóa ký riêng được giữ ở môi trường publisher; không đặt trong bundle, repository hoặc mount vào API. API chạy với UID 10001 và cần đọc được các file công khai này.

Ví dụ provision từ bundle đã review; thay các đường dẫn nguồn bằng file đã kiểm tra:

```sh
sudo install -d -o root -g root -m 0755 /opt/openviet/marketplace /opt/openviet/marketplace/packages
sudo install -o root -g root -m 0644 /reviewed/bundle/notes-1.ovpkg.json /opt/openviet/marketplace/packages/
sudo install -o root -g root -m 0644 /reviewed/bundle/publishers.json /opt/openviet/marketplace/publishers.json
```

Đặt `OVF_MARKETPLACE_HOST_DIR=/opt/openviet/marketplace` trong `deploy/prod/.env`, rồi dùng đủ hai file Compose trong các lần quản lý stack:

```sh
cd deploy/prod
docker compose --env-file .env -f compose.ghcr.yaml -f compose.marketplace.yaml --profile backup config --quiet
docker compose --env-file .env -f compose.ghcr.yaml -f compose.marketplace.yaml --profile backup up -d
```

Với build từ source, thay `compose.ghcr.yaml` bằng `compose.yaml` và bỏ profile backup. Overlay gắn riêng `packages/` và `publishers.json` vào `/opt/ovf-marketplace/`, đặt `read_only: true` và `create_host_path: false` cho cả hai mount. Docker từ chối khởi chạy nếu đường dẫn nguồn thiếu; không tự tạo một thư mục rỗng thay cho trust file. Các biến `OVF_MARKETPLACE_DIR` và `OVF_MARKETPLACE_TRUST_FILE` trong base stack là đường dẫn bên trong container; overlay đặt chúng về hai mount cố định.

Sau khi operator provision một phiên bản gói/trust mới, restart/recreate API bằng cùng các file Compose để kiểm tra chữ ký, quyền capability và tương thích schema tại startup. Tenant admin vẫn phải review và cài phiên bản mới. [Signed Marketplace](../../docs/signed-marketplace.md) mô tả định dạng gói và hợp đồng nâng cấp.

## Billing tùy chọn

`OVF_STRIPE_API_KEY`, `OVF_STRIPE_WEBHOOK_SECRET`, `OVF_STRIPE_PRICE_MAP` và `OVF_MARKETPLACE_RETURN_URL` đều được truyền vào API và để trống trong cấu hình mẫu. Billing tắt khi API key trống. Chỉ đặt đủ bốn biến sau khi đã cấu hình tài khoản provider, price map phía máy chủ, HTTPS return URL và webhook có chữ ký. Cấu hình không tự tạo giá, kích hoạt thanh toán hoặc gửi thư. Xem [hướng dẫn Stripe](../../docs/signed-marketplace.md#optional-stripe-configuration).

## Kiểm tra trạng thái và nghiệm thu

```sh
cd deploy/prod
docker compose --env-file .env -f compose.ghcr.yaml ps
curl -fsS http://127.0.0.1:8088/api/health
OVF_STAGING_URL=http://127.0.0.1:8088 node ../../scripts/staging-uat.mjs
```

Nếu đã dùng Marketplace, thêm `-f compose.marketplace.yaml` vào lệnh Compose. Từ thư mục gốc repository, `node scripts/check-production-compose.mjs` kiểm tra hai stack, quota mặc định/override, billing mặc định tắt, tag bắt buộc và hai mount chỉ đọc. Script dùng file env tạm độc lập, chỉ resolve cấu hình và không khởi chạy container.

## Sao lưu và danh tính

- PostgreSQL `pg_dump`/`pg_restore` và xác minh SHA-256: [operations.md](../../docs/operations.md). Profile `backup` có trong stack GHCR.
- Archive từng tenant, upload/download theo luồng và restore insert-only: [large-backups.md](../../docs/large-backups.md).
- Đăng nhập, signup/recovery và cấu hình OIDC: [identity.md](../../docs/identity.md). Đăng ký không tự cấp quyền vào dữ liệu doanh nghiệp.
- Tạo/chọn doanh nghiệp, lời mời và thu hồi phiên: [organizations.md](../../docs/organizations.md).
