# STYLE-06 · Thuộc tính lớp

Result: DEV

Xuất rồi đọc lại ký hiệu đơn ở ba định dạng và nhóm theo trường tên trong QML. Kiểm quyền xuất thay đổi, xem trước và XML không an toàn. Đặt OVF_QGIS_STYLE_DIR là thư mục dev trống để ghi tệp đối chứng cho QGIS.

Chạy bằng `node scripts/verify-gis.mjs` trên i7. Dữ liệu tổng hợp. QGIS 3.44.16 nạp được QML và SLD màu #6a3388. Kích thước điểm 2,6458333 mm ở 96 dpi tương ứng 10 px. QML phân loại giữ hai nhóm Mốc A và Mốc B. Kết quả kiểm tra độc lập và nghiệm thu được theo dõi riêng.

T147 kiểm mẫu OpenViệt giữ ký hiệu GNSS và từ chối tên hình tùy ý. QML và SLD xuất hình mặc định kèm cảnh báo.

Mẫu OpenViệt giữ mật độ. Kiểm từ chối bán kính ngoài giới hạn. QML và SLD hiện điểm nguồn.

T149 thay phần xuất hình mặc định ở T147 cho bảy mẫu điểm cơ bản, sáu kiểu nét và tám kiểu nền vùng. Mỗi ca đổi sang một hình khác trước khi đọc lại cùng tệp. QML và SLD lưu theo quy ước của từng định dạng. Dấu chuyên ngành và chấm vùng dùng mẫu OpenViệt. Không suy ra ảnh kết xuất giống từng điểm ảnh.

Kiểm bằng Python của QGIS 3.44.16 trong vùng dev không nối mạng, với lệnh `python3 scripts/check-gis-styles.py "$OVF_QGIS_STYLE_DIR"` trên đúng bộ tệp tổng hợp. Không chạy với thư mục tệp ngoài. Bản đầu QGIS đã mở được cả 42 tệp nhưng nhầm lưới chéo QML thành tô đặc và sáu kiểu gạch SLD thành chấm. Kiểm từng tên hình, góc, kiểu bút hoặc mẫu nét, kể cả khi mở tệp không báo lỗi.
