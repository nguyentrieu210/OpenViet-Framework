# Triển khai Production / Staging (`OpenViet-Framework`)

Thư mục này cung cấp 2 cấu hình Docker Compose hoàn chỉnh với **PostgreSQL 17 (RLS `NOBYPASSRLS`)**, **Valkey 8**, **MinIO least-privilege**, **Caddy 2 HTTPS**, và **Backup định kỳ**:

- `compose.ghcr.yaml` **(Khuyên dùng)**: kéo trực tiếp image đã build sẵn từ GitHub Container Registry (`ghcr.io/nguyentrieu210/openviet-framework-*:v1.2.0`), triển khai trong < 1 phút mà không cần biên dịch Rust/Node trên máy chủ.
- `compose.yaml`: build image trực tiếp từ mã nguồn local.

## Triển khai nhanh với GHCR

```sh
cd deploy/prod
cp .env.example .env
# Sửa toàn bộ mật khẩu, OIDC (hoặc OVF_ALLOW_HS256_IN_PROD=1 cho staging) và OVF_SITE_ADDRESS trong .env
docker compose -f compose.ghcr.yaml --profile backup up -d
```

## Kiểm tra trạng thái

```sh
docker compose -f compose.ghcr.yaml ps
curl -fsS http://127.0.0.1:8088/api/health
```

## Sao lưu & Khôi phục thủ công

- **Database toàn cục (`pg_dump` / `pg_restore` + SHA-256)**: xem [operations.md](../../docs/operations.md).
- **Snapshot từng tenant qua UI/API (`v1.2.0`)**: mở Workbench → **Quản trị nền tảng → Sao lưu & Khôi phục** hoặc gọi `POST /api/admin/backups` và `POST /api/admin/backups/{id}/restore`.
