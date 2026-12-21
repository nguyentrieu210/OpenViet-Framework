# Đo trên Chromium CPU, 21/12/2026
Chạy node e2e/flycam.rays.mjs c1057dc 078bb71 tại checkout này. Cùng 165 ảnh thu nhỏ tổng hợp 48×48, 15×11 vị trí, có mảng cháy và sai lệch kênh đỏ. Đo chênh đỏ tuyệt đối trung bình giữa ảnh cạnh nhau sau bù trên màu chuẩn. Bài riêng dùng mặt sóng hình sin 512×128 ở 5 cm/ô với tia xiên, đo cực đại |tỷ lệ diện tích chiếu − 1| ở hàng giữa. Thời gian cộng refine và limitRays, trung vị 3 lần sau làm nóng.

| Bản | Chênh đỏ /255 | Biến dạng cực đại | Đảo mặt | ms |
|---|---:|---:|---:|---:|
| c1057dc | 19.291 | 43.59% | 0 | 373.0 |
| 078bb71 | 0.665 | 43.59% | 0 | 557.6 |
| 188 | 0.599 | 26.46% | 0 | 550.6 |

Không đo thời gian cả chuyến bay. Không có ảnh gốc 165 tấm, mốc đo và bình đồ Metashape tương ứng để kết luận ngang chất lượng. Siết độ dốc có thể làm giảm độ nổi của chi tiết cao trên bề mặt dùng để chiếu. DSM đầu ra độc lập.
