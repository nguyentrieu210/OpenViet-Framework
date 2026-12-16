# DOCK-07 · Chú giải và bộ lọc cây

Result: DEV

Chạy Chromium với hai lớp giả lập. Nhấp đúp vùng để sửa nhóm và zoom tối thiểu. Kiểm tra ký hiệu và Z1–22 trong cây và chú giải. Thu nhóm rồi mở menu của tập chọn, lọc cây và chọn vùng trên bản đồ. Lớp bị lọc khỏi cây vẫn có trong chú giải và vẫn chọn được. Ký hiệu dựa vào kiểu đang áp dụng.

Còn thiếu kiểm chứng trực tiếp QGIS, quy tắc ký hiệu nhiều hạng và tỷ lệ in.

Đợt T145 dùng cùng điều kiện hiển thị ở cây và chú giải in. Kiểm thêm nhãn vùng có lỗ và số lượng sau khi lọc. Cần so dấu, nét đứt và họa tiết native.

T147 dùng chung hình mẫu cho dòng lớp, tab Chú giải và từng hạng màu. Màu tự động theo thuộc tính vẫn chỉ minh họa mẫu gốc.

T162 · LiveApp.tsx dòng 521–523 và QgisWorkspace.tsx ở 0c49d376 dùng vùng nhìn sau di chuyển. Ca mới tách bộ lọc cây và chú giải, kiểm pan, xoay, nghiêng, ẩn lớp và ngoài tỷ lệ. Đo trên hình đã nạp, không đo số điểm ảnh bị che bởi lớp khác.
