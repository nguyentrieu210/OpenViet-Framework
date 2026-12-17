# Kiểm tra bàn làm việc Flycam SPEC 115

Chạy kiểm thử đơn vị Flycam, kiểm tra không có mã màu trong flycam.css, kiểm tra kiểu của web và workbench, dựng flycam.html vào thư mục tạm rồi chạy luồng cục bộ và luồng bàn làm việc trên Chromium.

Verification: node scripts/verify-flycam-workbench.mjs

Chạy thêm trên máy dev, ngoài lệnh trên vì cần Python có OpenCV, rasterio, Pillow và vài phút xử lý: `node e2e/flycam.wasm.mjs <dist>` (gồm chạy tiếp và S3), `node scripts/verify-gis.mjs`, `node e2e/spatial-tools.local.mjs` và ca EXT-03 cho ứng dụng nhúng. `e2e/flycam.desktop.mjs` cần Electron và nhân Windows nên chỉ sửa theo bố cục mới, chưa chạy ở đây.

Mã: `FlySpace.tsx` giữ Dockview và bố cục, `Chrome.tsx` giữ thanh trình đơn, thanh công cụ, hộp thoại và sổ lệnh, `Workspace.tsx` giữ cây và khung Ảnh, `Reference.tsx` giữ bảng tham chiếu. `Results.tsx` tách thành ModelView, OrthoView, DemView, Report và ExportPane để SPEC 116 thay phần hiển thị mà không đụng bố cục.
