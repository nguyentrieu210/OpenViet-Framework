# EXT-11 · Đọc theo vùng

Result: DEV

Mốc cũ 0c49d376, viewport-preview.ts. Đối chiếu với Rust map_render.rs, catalog.rs và ovg-storage viewport.rs. Giới hạn nguồn 50.000, cửa sổ trả tối đa 1.000 đối tượng, 20.000 vị trí hoặc 2 MiB. Trang thuộc tính vẫn đọc 500 hàng độc lập. Hình trong cửa sổ chưa có thuộc tính dùng ký hiệu cơ bản. Lớp lọc theo thuộc tính chỉ dùng bản ghi đã đọc đầy đủ. Nguồn XY dạng điểm, đường hoặc vùng do nhập, xử lý hoặc tham chiếu mới đọc theo vùng. Nguồn vẽ tay tiếp tục dùng trang gốc vì render_snapshot từ chối manual với 422 UNSUPPORTED_TRANSFORMATION dù vẫn cho đọc đối tượng.

Ca Chromium SVG dùng lớp tổng hợp 1.201 điểm. Giữ yêu cầu đầu, di chuyển, trả yêu cầu cũ sau yêu cầu mới, kiểm nhãn của điểm chỉ có ở trang cuối, mở hộp sửa và hủy. Thu hồi quyền phải loại hình và dữ liệu đã đọc. Ca Node bao phủ miền Mercator, xoay 89,4°, nghiêng 20°, đổi zoom, sai phiên bản và ID. MapLibre dùng giản lược khi chia ô cho lớp dày. Tọa độ thuộc tính và bản ghi dùng khi sửa lấy từ feature API.

Chưa chứng minh tải hỗn hợp 50.000 đối tượng trên GPU thật, biến đổi CRS vùng đặc thù và nguồn vượt giới hạn truy vấn toàn lớp. Không xem kiểm thử HTTP giả lập là chứng nhận quyền triển khai.
