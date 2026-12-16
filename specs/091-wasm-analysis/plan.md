# Tích hợp và phát hành
Mở rộng Rust WASM 090. Dùng worker riêng, đọc GeoTIFF theo dải có lề, tính trên số thực, kết xuất GeoTIFF. Dùng phân trang 500 đối tượng và phiên bản của GisClient. Không đổi API. Đối chiếu kết quả với PROJ theo cùng tham số, không thay thế kiểm định mốc thực địa. Phát hành từ nhánh đang phục vụ và giữ phiên bản trước.
Verification: node scripts/verify-analysis.mjs
