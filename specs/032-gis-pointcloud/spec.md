# SPEC 032 — Đám mây điểm và phân tích 3D trong Workbench

Nguồn yêu cầu: OpenVietGis SPEC 094 tại main a1466a6b, FR-001 đến FR-005, FR-009 đến FR-012 và SC-001. OpenVietGis PR #248 đã gỡ giao diện Web (CesiumJS) và Desktop (Tauri) của SPEC 094. Ở main f54fefb, khung "Đám mây điểm và lưới" (`CloudScene.tsx`) chỉ đọc XYZ và tô màu theo độ cao. Mã FR giữ đúng số của SPEC 094 để dễ đối chiếu. FR-006 đến FR-008 (lọc mặt đất, DTM, xuất LAS) thuộc OpenVietGis và chờ chọn host. SPEC 006, 028 và 029 (US8, US9, FR-079) vẫn áp dụng.

Ngoài phạm vi: tải COPC hoặc EPT từ xa theo cấp chi tiết (SPEC 029 FR-079, task T081), vẽ đám mây trên bản đồ MapLibre, sửa lớp từng điểm, đổi datum hoặc độ cao.

## US1 (P1) Đọc lớp ASPRS và lọc điểm

- FR-001 Worker đọc LAS, LAZ, COPC và ô gốc EPT giữ phân loại, số thứ tự phản xạ và cường độ của định dạng điểm 0–3 và 6–8. Worker đọc mã EPSG của hệ ngang khai báo trong VLR GeoKey hoặc WKT nếu có, chỉ mã gốc, không lấy mã lồng của datum, hệ cơ sở hay hệ độ cao. Khi lấy mẫu theo giới hạn điểm, thuộc tính đi cùng tọa độ của chính điểm đó.
- FR-002 Chế độ màu "Lớp ASPRS" dùng bảng chuẩn 0–18. Chú giải liệt kê các lớp có trong mẫu kèm số điểm. Người dùng ẩn hoặc hiện được từng lớp.
- FR-003 Lọc hiển thị theo lớp bị ẩn, khoảng độ cao và khoảng cường độ, tính cả hai đầu. Bộ lọc áp lên mọi khung mới (đổi vùng, đổi giới hạn điểm) và không đọc lại nguồn chỉ để lọc.
- SC-001 Test đơn vị phủ: giải mã LAS 1.2 (định dạng 1 và 3) và LAS 1.4 (định dạng 6 và 7) có lớp, phản xạ, cường độ và EPSG; LAZ thật của bộ dữ liệu cũ; số đếm của chú giải; biên của bộ lọc; phép đo; chọn điểm mặt cắt và CSV; tầm nhìn; OBJ sang GLB rồi đọc lại.
- SC-002 Chromium: mở LAS tổng hợp có bốn lớp thì chú giải đúng số điểm. Ẩn lớp 6 thì số điểm hiển thị giảm đúng bằng số điểm lớp 6. Bộ lọc độ cao và cường độ vẫn còn sau "Lọc vùng".

## US2 (P1) Đo 3D và mặt cắt

- FR-004 Phép đo chọn điểm thật đang hiển thị gần con trỏ nhất, trong 6 px, ưu tiên điểm gần người xem. Không trúng điểm nào thì không chọn và báo rõ. Không lấy độ cao từ ảnh hiển thị (SPEC 029 US8). Kết quả gồm khoảng cách nghiêng SD, khoảng cách ngang √(SD²−ΔH²), ΔH, chiều dài đường gấp khúc (3D và ngang) và diện tích ngang của đa giác. Đa giác tự cắt bị từ chối. Hệ phẳng theo mét thì tính trực tiếp. Hệ địa lý và Web Mercator (EPSG:3857) thì đổi sang mặt phẳng tiếp tuyến cục bộ. Không rõ hệ thì ghi kết quả theo đơn vị nguồn, không gọi là mét.
- FR-005 Mặt cắt dùng hai điểm đã chọn và bề rộng hành lang 0,1–1000 m. Lấy các điểm đang hiển thị (sau lọc) nằm giữa hai đầu và lệch ngang không quá nửa bề rộng. Sắp theo lý trình, vẽ biểu đồ và xuất CSV `station_m,offset_m,height_m,classification,longitude,latitude`. Kinh độ, vĩ độ đổi bằng `displayCrs.ts`. Không rõ hệ thì để trống hai cột này và cảnh báo.
- SC-003 Chromium: đo hai điểm cho SD, HD và ΔH đúng tới 0,01 m. CSV mặt cắt tải về có đúng tiêu đề, sắp theo lý trình, chỉ có điểm trong hành lang và không có lớp đã ẩn.

## US3 (P2) Tầm nhìn, bóng đổ và mô hình OBJ

- FR-009 Tầm nhìn giữa hai điểm đã chọn lấy mẫu đoạn thẳng 3D theo độ cao của hình học đang hiển thị (điểm, đỉnh lưới, GLB). Kết quả là thấy được, vật cản đầu tiên (lý trình và độ cao), hoặc chưa xác định khi mẫu không có độ cao và không có gì chắn. Đoạn thẳng vẽ xanh tới vật cản, đỏ sau vật cản, xám khi chưa xác định.
- FR-010 Mặt trời và bóng đổ theo ngày giờ người dùng chọn: bật chiếu sáng và bản đồ bóng, lưới và 3D Tiles đổ bóng, tắt thì trả lại trạng thái trước. Chờ chủ dự án chọn bộ dựng 3D.
- FR-011 Nhập OBJ đọc bản ghi `v` và `f` đa giác (chia quạt, chỉ số âm), tối đa 100 000 tam giác và 10 MiB. Kết quả là GLB một mesh, bộ đệm nhúng, được `glb()` trong `cloudMesh.ts` nhận và hiện trong khung.
- FR-012 Mọi đầu vào mới được kiểm tra tại biên. Lỗi hiện bằng thông báo tiếng Việt rõ ràng.
- SC-004 Chromium: tầm nhìn qua một mái nhà tổng hợp báo vật cản đúng lý trình, sai số không quá 0,5 m, màu xanh và đỏ đúng đoạn. OBJ có mặt tứ giác và chỉ số âm mở được. OBJ quá 100 000 tam giác bị từ chối.
