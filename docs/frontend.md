# Giao diện OpenViet

Cổng tổ chức và ERP dùng cùng mã nguồn web, điểm khởi động React và Workbench. Chạy `corepack pnpm install --frozen-lockfile` tại thư mục gốc trước khi dựng.

| Cấu hình | Phát triển | Dựng | Kết quả |
| --- | --- | --- | --- |
| Cổng OpenViet | `corepack pnpm dev` | `corepack pnpm build` | `apps/web/dist` |
| ERP | `corepack pnpm dev:erp` | `corepack pnpm build:erp` | `apps/web/dist-erp` |

Đặt `OVF_API_PROXY` khi phát triển nếu API tương ứng chạy ở địa chỉ khác `http://127.0.0.1:8080`. Mỗi bản phát hành dùng đường dẫn cùng nguồn `/api` của dịch vụ tương ứng.

## Thành phần dùng chung

- `packages/workbench/src/brand` chứa biểu tượng chữ V trên ba nếp gấp, hình ruộng bậc thang và bảng màu. Dùng xanh lam cho thao tác chính, xanh ngọc cho điểm nhấn và màu theo chủ đề cho nền, chữ và đường viền.
- Dùng `ProductMark`, `Landscape`, `DirectoryTools` và `AppTile` từ Workbench. Phím Escape xóa tìm kiếm. Thẻ ứng dụng là liên kết có thể mở trong tab mới.
- Đăng ký màn hình ERP trong `apps/web/src/erp/business/catalog.ts`. Chỉ mở nghiệp vụ được bật qua `/api/erp/apps`. Dùng `BusinessWorkspace` cho thanh công cụ, tab và tác vụ hồ sơ. Máy chủ kiểm soát quyền.
- Cổng tổ chức dùng ApplicationShell và danh mục theo tài khoản. Cloud nằm trong Workbench. App Manager tiếp tục mở các dịch vụ theo địa chỉ đã xác thực. ERP giữ luồng đăng nhập trực tiếp, không chuyển token của cổng sang nguồn khác.

Sáu ứng dụng ERP, phần mở rộng Workbench và thông báo giấy phép được chuyển từ OpenViet-ERP tại `9cb74feb0c5cee4e981399f62de2761bbfbf65ec`. Khi phát hành, ghim commit giao diện đã thử cùng phiên bản API ERP.

## Bản đồ chi phí và nét ký

Màn hình chi phí dùng trường `overview` từ API ERP đã lọc theo tenant. Nếu API cũ chưa trả trường này, người dùng vẫn xem được báo cáo.

Mã Rust tạo lớp phủ nét ký thuộc OpenViet-ERP. Tại thư mục gốc ERP, chạy `node scripts/build-ink.mjs ../OpenViet-Framework` với đường dẫn tới bản sao Framework để tạo lại `ink.generated.js`. Chạy `node --test apps/web/tests/*.test.mjs` tại Framework và kiểm tra giao diện bằng `corepack pnpm build:erp` trước khi cập nhật `frameworkWeb` trong ERP.
