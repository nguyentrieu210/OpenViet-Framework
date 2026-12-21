# Kế hoạch kiểm chứng
Dùng bản Rust đa luồng của WebSfM đã ghim. Đo trên Chromium cùng máy, cùng ảnh, đối chiếu camera, sai số chiếu lại, DSM, Ortho và báo cáo. Kiểm tra worker và GPU từ sự kiện chạy.
Verification: node scripts/verify-flycam-perf.mjs
