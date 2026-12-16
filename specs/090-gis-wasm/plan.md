# Kế hoạch 090
Rust geo độc lập, Rust 1.89.0 wasm32-unknown-unknown, phát hành kèm nhị phân có thể dựng lại. Worker theo yêu cầu, chạy song song tối đa hai phép đo theo lô. Không thay API, quy tắc ghi và CRS máy chủ. Buffer dùng phép chiếu cục bộ xấp xỉ, các phép tập hợp dùng mặt phẳng kinh vĩ độ cho vùng nhỏ. Chạy kiểm thử tổng hợp, kiểm tra kiểu và đóng gói GIS. Đối chiếu trình duyệt tại dev trước khi phát hành. Phát hành sau khi xác minh bản tích hợp theo phê duyệt ngày 16-12-2026. Giữ bản trước để khôi phục.
Verification: node scripts/verify-gis-wasm.mjs
