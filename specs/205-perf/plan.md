Verification: node e2e/perf.mjs

Cố định phiên bản Rust và wasm-bindgen. Kiểm chứng kernel trước khi nối vào Workbench. So sánh trên Chromium cùng dữ liệu, kiểm tra TypeScript và build. Kiểm tra quyền và trạng thái triển khai riêng trước phát hành. Giữ nguyên sandbox CAD. Nếu không có dữ liệu thật, ghi rõ giới hạn và không kết luận về sai số ảnh thật.

## Tái lập

Dùng Node 26, pnpm theo package.json, Chromium Playwright 1.56.1. Cài Rust nightly-2025-10-01 với rust-src và wasm-bindgen-cli 0.2.105. Chạy bash tools/perf/build.sh khi đổi kernel. Bản phát hành chứa cả JS và WASM. Chạy pnpm install --frozen-lockfile và build apps/web với npm_config_include=dev cho WebSfM. Áp dụng deploy/prod/flycam-isolation.conf khi phát hành. Với CAD, cập nhật scripts/spatial-bridge.js trong gói tĩnh và tạo lại SHA256SUMS.

## Kết quả thử trên i7-14700T, 8 vCPU

- GIS đối chiếu thứ tự của 5.000 kết quả từ 10.000 điểm và toàn bộ byte của 3.000 polygon từ 6.000 polygon. Chi phí khởi tạo Rayon có thể lớn hơn lợi ích trên dữ liệu nhỏ. Giữ WASM tuần tự cho lớp điểm và lớp dưới 12.000 bản ghi khi chồng lớp.
- CAD đối chiếu sandbox qua e2e/spatial-sandbox.local.mjs. Tệp DXF mẫu trả 45.859 byte. Worker chuẩn bị sớm khi kéo tệp. Phép biến đổi Rayon thuộc chế độ tham chiếu bản vẽ trong GIS. Phần mềm CAD độc lập vẫn dùng bộ phân tích WASM cũ và không được cấp quyền cùng nguồn.
- 3D kiểm tra 32.768 hộp và 6 triệu đỉnh PLY tổng hợp. Đo thời gian xuất hiện bản xem trước riêng với thời gian đọc toàn bộ tệp.
- Flycam chạy e2e/flycam.websfm.mjs với CHECK_RAYON=1 và riêng STAGE_TEST=1. Tám ảnh thử cho 2.187 điểm liên kết. Ảnh Ortho PNG trùng SHA-256 khi chạy cũ, mới và khôi phục sau mỗi mốc.
- Giới hạn đo gồm WebGPU phần mềm, dữ liệu tổng hợp và tải CPU nền khác nhau. Chưa kết luận tốc độ trên GPU vật lý, DXF lớn hoặc bộ 165 ảnh thật. Ngân sách trong một Workbench là giới hạn mềm, không áp đặt toàn bộ trình duyệt.

Tích hợp lại trên FLY-204. Giữ nguyên bộ nhớ đệm các phần sản phẩm, sử dụng Blob trực tiếp ở bên trong pack. Kiểm tra lại với run-204 và giữ đường dẫn tài nguyên tĩnh perf204.
