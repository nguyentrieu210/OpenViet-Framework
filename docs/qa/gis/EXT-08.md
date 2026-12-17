# EXT-08 · Đám mây điểm và lưới

Result: DEV

Kiểm LAS tổng hợp, LAZ và COPC ellipsoid MIT từ bộ dữ liệu cũ, EPT ghép mô phỏng, lấy mẫu, lọc và thay nguồn. Đọc tuần tự trong worker. Giới hạn dung lượng và điểm chưa chứng minh trần bộ nhớ trình duyệt. Chưa có tải phân cấp từ xa, cây tile và tham chiếu địa lý 3D đầy đủ.

Chạy bằng `node scripts/verify-gis.mjs` trên i7.

Lượt 17/12 trên i7 từ f54fefb cùng ca mới, Chromium 160.0.8195.19 headless. Thêm 3D Tiles vào ca trình duyệt. tileset.json có root.content.uri trỏ ra ngoài thư mục bị từ chối. tileset.json kèm 0.glb nhúng một đỉnh hiển thị 3D Tiles · ô gốc · tọa độ cục bộ · 1 hiển thị. Chỉ đọc ô gốc, chưa duyệt cây tile, chưa áp transform và tham chiếu địa lý.
