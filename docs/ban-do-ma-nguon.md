# OpenViệt Framework và các ứng dụng

Một tổ chức dùng Framework để quản lý thành viên, chọn ứng dụng và xử lý hồ sơ. Ví dụ, người khảo sát nhận việc ở Hộp việc, mở bản đồ GIS để nộp kết quả. Sau đó, người phụ trách chi phí xử lý đề nghị thanh toán trong ERP. Mỗi ứng dụng kiểm tra quyền trên dữ liệu mình quản lý.

## Tìm đúng kho mã

| Khi cần thay đổi | Bắt đầu ở đâu |
| --- | --- |
| Cổng đăng nhập, tổ chức, màn hình làm việc và biểu mẫu | [Framework](../README.md) cung cấp giao diện dùng chung, API hồ sơ và công cụ phát triển ứng dụng. |
| Nhân sự, kho, sổ cái, phê duyệt và ký tay nội bộ | [OpenViet-ERP](https://github.com/nguyentrieu210/OpenViet-ERP) giữ nghiệp vụ. Màn hình ERP nằm ở [apps/web/src/erp](../apps/web/src/erp). |
| Bản đồ, lớp, đối tượng và xử lý không gian | [GIS Workbench](../packages/workbench/src/gis) hiển thị bản đồ. [OpenVietGis](https://github.com/nguyentrieu210/OpenVietGis) cung cấp API Rust, PostGIS và các bộ xử lý. |
| Vẽ, mở và lưu bản vẽ kỹ thuật | [OpenVietCAD](https://github.com/nguyentrieu210/OpenVietCAD) chứa mã Open CAD Studio. Framework có [cấu hình đóng gói bản web](../deploy/service-apps/Dockerfile.cad). |

[App.tsx](../apps/web/src/App.tsx) chọn giao diện theo cấu hình khi dựng bản web. Cổng tổ chức, ERP và GIS dùng chung mã nguồn giao diện nhưng có thể chạy ở các địa chỉ khác nhau. Khi điều tra lỗi, kiểm tra phiên bản thực tế của cả giao diện và API. ERP chọn phiên bản giao diện qua [frameworkWeb](https://github.com/nguyentrieu210/OpenViet-ERP/blob/main/package.json).

## Cấu trúc Framework

| Thành phần | Tệp và thư mục chính |
| --- | --- |
| Đăng nhập, tổ chức và quyền | [ApplicationShell](../packages/workbench/src/ApplicationShell.tsx) mở phiên. [Identity](../crates/server/src/identity.rs), [tổ chức](../crates/server/src/organizations.rs) và [phân quyền](../crates/engine/src/authz.rs) xử lý phía máy chủ. Xem [OpenViet ID và Rauthy](identity.md). |
| Màn hình làm việc | [WorkbenchApp](../packages/workbench/src/WorkbenchApp.tsx) và [WorkspaceDock](../packages/workbench/src/WorkspaceDock.tsx) quản lý các bảng và thẻ. [Ứng dụng desktop](../apps/desktop) dùng Tauri. |
| Mô hình hồ sơ | [ovf-core](../crates/framework/src) khai báo DocType, quy tắc và quan hệ giữa ứng dụng. [ovf-engine](../crates/engine/src) xử lý dữ liệu, giao dịch, lịch sử và sự kiện. [ovf-server](../crates/server/src) cung cấp API. |
| Tạo ứng dụng | [Studio](doctype-studio.md) thiết kế biểu mẫu. [SDK](app-sdk.md) hướng dẫn phát triển ngoài kho. [ovf-plugins](../crates/plugins) chạy plugin Wasm với quyền giới hạn. |
| Cài đặt và nâng cấp | [Kho gói đã ký](signed-marketplace.md) và [ứng dụng chạy thành dịch vụ](service-apps.md) có quy trình riêng. [API dịch vụ](../crates/server/src/service_apps.rs) ghi yêu cầu. [Chương trình trên máy chủ](../scripts/service-apps.mjs) thực hiện theo [cấu hình triển khai](../deploy/service-apps). |
| Tệp và ảnh khảo sát | [Cloud](../crates/server/src/cloud.rs) quản lý kho tệp. [GIS Server](cloud-gis-server.md) xuất bản lớp ảnh từ dữ liệu đã xử lý. [Trình xem 3D](../deploy/service-apps/viewer) mở PLY, STL và OBJ. |
| AI và tài liệu | [AI trên bảng](table-ai.md) làm việc với vùng dữ liệu được chọn khi có nguồn AI. Xem [xuất tệp](ai-artifacts.md), [MCP](../crates/server/src/mcp.rs) và [in PDF](../crates/server/src/print_pdf.rs). |
| Website và khách hàng | [WebsiteCms](../packages/workbench/src/WebsiteCms.tsx) và [API website](../crates/server/src/website.rs) quản lý trang, biểu mẫu và nội dung xuất bản. |
| Vận hành | [Nhập và xuất dữ liệu lớn](large-data-operations.md), [sao lưu](large-backups.md), [triển khai](production-deploy.md) và [điều kiện phát hành](release-readiness.md). |

## Theo dấu một công việc từ bản đồ đến sổ cái

1. Đọc [quy ước tích hợp](ecosystem-integration.md) để phân biệt tổ chức Framework, tổ chức GIS và công ty kế toán. Việc bật ứng dụng và việc cấp quyền nghiệp vụ là hai bước riêng.
2. Từ [GIS Workbench](gis-workbench.md), theo yêu cầu của [máy khách GIS](../packages/workbench/src/gis/api.ts) đến API dự án và lớp. GIS kiểm tra quyền của người dùng trên tài nguyên.
3. Đối chiếu [sự kiện nghiệp vụ và biên nhận](ecosystem-events-and-upgrades.md) với [mã tiếp nhận](../crates/server/src/ecosystem.rs). Mở [Hộp việc](../packages/workbench/src/EcosystemWorkItems.tsx) để xem cách giao diện sử dụng dữ liệu.
4. Xem [kịch bản khảo sát và duyệt chi của ERP](https://github.com/nguyentrieu210/OpenViet-ERP/blob/main/docs/survey-journey.md). Kịch bản dùng dữ liệu thử và điểm đại diện của dự án. Muốn phân bổ chi phí cho từng đối tượng bản đồ cần có liên kết chi tiết hơn.

## Bắt đầu phát triển

- **Thêm biểu mẫu** — đọc [mẫu nghiệm thu khảo sát](survey-low-code-sdk.md) và [ứng dụng kho dụng cụ](../examples/toolroom/README.md).
- **Sửa giao diện** — đọc [hướng dẫn frontend](frontend.md) và [bộ kiểm thử trình duyệt](../e2e).
- **Sửa xử lý dữ liệu** — đối chiếu [đặc tả](../specs/README.md), [mã máy chủ](../crates/server/src/lib.rs) và [kiểm thử máy chủ](../crates/server/tests).

Các liên kết mô tả nơi đặt mã và phạm vi thử nghiệm. Trạng thái của từng tổ chức còn phụ thuộc vào phiên bản đã triển khai, ứng dụng được bật và quyền của tài khoản.
