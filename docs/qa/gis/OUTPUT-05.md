# OUTPUT-05 · GIS desktop

Result: DEV

So SVG với PNG và khổ tài liệu in, kiểm tra khi mất quyền. Chromium dựng lại PDF từ cùng tài liệu in. PDF.js đọc được đúng một trang 277 × 161 mm (dung sai 1 mm), tên lớp Điểm khảo sát và tệp phông nhúng. Kiểm tiếp phông trên thiết bị đích.

Trên i7, PyQGIS 3.44.16 Solothurn tạo khung EPSG:3857 tại xích đạo, xoay 37°, phạm vi 5.120 m. A4 ngang 150 dpi cho 1753 × 1240 px, khung rộng 277 mm với tỷ lệ 1/18483,75451. A4 dọc 300 dpi cho 2480 × 3507 px, khung rộng 161 mm với tỷ lệ 1/31801,24224. Mẫu số trùng, sai khác làm tròn ảnh tối đa một pixel. Ở 10° và 60°, QGIS giữ nguyên tỷ lệ hệ chiếu. Phép thử bổ sung tách giá trị này khỏi xấp xỉ mặt đất theo cosin vĩ độ. Lưới có thể hiện theo WGS 84, hệ chiếu khung vẫn là EPSG:3857.

Gateway và Rust trên dữ liệu PostGIS tổng hợp trả PDF 229895 byte và PNG 43372 byte, cùng tỷ lệ 1/7240. Đã kiểm chữ ký tệp và SHA-256.

Đối chiếu 0c49d376 và hợp đồng 277af6fb. Ca tại e2e/parity/OUTPUT-05.mjs dùng dữ liệu tổng hợp trong vùng dev trên i7. Cần đối chiếu riêng với QGIS trước khi nghiệm thu.
