# GIS Workbench trong OpenViet Framework

Cổng OpenViet, ERP và GIS dùng chung `WorkbenchFrame` của Framework. Khung này chứa thanh trên, điều hướng, bảng lệnh, cài đặt giao diện và thanh trạng thái. GIS cung cấp bộ chọn tổ chức, dự án và công cụ tạo lớp trong vùng làm việc. Mở tài khoản ở góc trên bên phải để đăng xuất.

Framework tạo một Dockview cho không gian GIS. Bản đồ, lớp dữ liệu, thuộc tính và bảng dữ liệu là các bảng ngang cấp trong Dockview đó. Bố cục được lưu theo người dùng, tổ chức và dự án. Điện thoại dùng bố cục tab riêng. Để khôi phục bố cục mặc định, mở **Cài đặt giao diện** rồi chọn **Đặt lại bố cục** sau khi lưu hoặc hủy chỉnh sửa.

ERP và GIS vẫn có bản dựng web và phiên API riêng. Máy chủ OpenVietGIS quản lý phiên OpenViet ID, tổ chức, quyền dự án, CSRF, lớp và dữ liệu không gian. Người dùng vào `/app`, chọn tổ chức và dự án. Liên kết chi phí khảo sát từ ERP có dạng `/app/organizations/{organization_id}/projects/{project_id}/map`. Nếu không có quyền hoặc mã dự án sai, màn hình báo lỗi và không tự mở bản đồ khác.

## Làm việc trên bản đồ

1. Chọn **Dự án mới** nếu tài khoản được phép. Tạo **Lớp mới** với hình học điểm, đường hoặc vùng. Đặt tên và khai báo thuộc tính. Máy chủ quyết định quyền ghi.
2. Chọn lớp để bật hiển thị, đổi màu, chọn một đối tượng hoặc di chuyển đến vị trí của nó. Dùng **Vừa bản đồ** để xem toàn bộ phần dữ liệu đã tải. Bấm Ctrl+K để tìm lệnh hoặc mở lại bảng đã đóng.
3. Trong **Thuộc tính**, thêm đối tượng bằng chuột hoặc nhập tọa độ WGS 84. Áp dụng hình học rồi điền thuộc tính và lưu. Chỉ có thể sửa hình học đơn được hỗ trợ trên nguồn EPSG:4326. Xóa cần xác nhận. Khi người khác đã cập nhật dữ liệu, đối chiếu thay đổi trước khi xác nhận bỏ bản nháp để tải lại.
4. **Bảng dữ liệu** sắp xếp và tìm trong phần đã tải. Mỗi lượt đọc tối đa 500 đối tượng mỗi lớp. Dùng **Tải thêm đối tượng** để mở rộng kết quả. Ban đầu bật tối đa bốn lớp đọc được. Không dùng số hiển thị để suy ra tổng toàn dự án.

Đây là giao diện vector. Chưa bao gồm nền ảnh trực giao, biên tập topo nâng cao, quản lý quyền tổ chức, quy trình đồng ý của bên thứ ba hoặc bộ công cụ QGIS. Không gửi tọa độ đến dịch vụ bản đồ bên ngoài.

## Dựng và kiểm tra

Từ thư mục gốc, dùng Node 24 và Corepack. Đặt `OVF_API_PROXY` trỏ đến máy chủ GIS QA khi chạy `corepack pnpm dev:gis`. Cấu hình origin chuyển hướng đăng nhập trên GIS và OpenViet ID khớp với trang web. Bản phát hành luôn gọi `/api/v1` cùng origin.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm build:gis
node --test packages/workbench/tests/gis-*.test.mjs
# Cần @playwright/test và Chromium trong môi trường kiểm thử
node e2e/gis-workbench.mjs
```

Bộ Chromium trên dùng API tổng hợp. Kiểm tra riêng với PostGIS trước khi đưa vào sử dụng. Đầu ra là `apps/web/dist-gis`. Việc chọn ứng dụng diễn ra khi dựng.

## Gói App Manager

Dùng proxy của chính phiên bản OpenVietGIS tương thích, đã đối chiếu cấu hình tại `42d8cb201271a98587d03a38dd2e67d5a0589c30`. Truyền tham chiếu ảnh proxy kèm digest cho biến GIS_PROXY_IMAGE.

```sh
docker build -f deploy/service-apps/Dockerfile.gis --build-arg GIS_PROXY_IMAGE="$GIS_PROXY_IMAGE" -t openviet-gis-workbench:qa .
```

Trình dựng giữ nguyên các tuyến API, WebSocket, quy tắc che log và giới hạn truy cập metrics. Nó dừng nếu không nhận diện được cấu hình dự kiến. Dùng digest ảnh kết quả cho web của `openviet_gis` với `webRole=workbench`. Giữ nguyên ảnh proxy và `webRole=api-proxy` của `openviet_gis_server`. Trước khi phát hành, thử tải lại liên kết sâu, đăng nhập và đăng xuất qua OpenViet ID, kiểm tra quyền đọc và ghi bằng hai tài khoản QA, kiểm tra health của web và API.
