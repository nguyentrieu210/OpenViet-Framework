# OpenViệt Flycam · Windows x64 · Bản thử nghiệm

## Mở ứng dụng

Giải nén toàn bộ OpenViet-Flycam-Windows-x64.zip vào thư mục riêng có quyền ghi. Mở OpenViet-Flycam.exe bên trong. Giữ nguyên thư mục resources. Chương trình có sẵn COLMAP CPU qua PyCOLMAP, bộ máy Rust OpenViệt và các thư viện xử lý ảnh. Không cần cài Python, máy chủ web hay gói GPU. Bản thử chưa ký mã. So SHA-256 với tệp đi kèm trước khi dùng.

## Dự án đầu tiên

1. Kéo thả JPEG hoặc bấm Chọn ảnh. Có thể thêm nhiều đợt. Dùng bộ lọc tìm bản trùng, ảnh lỗi và thiếu GPS. Mỗi bản trùng khớp toàn bộ nội dung chỉ tham gia tính toán một lần. Nên dùng cùng kích thước và camera, ảnh chụp gần thẳng đứng, có độ chồng phủ. Chọn ít nhất ba ảnh khác nhau.
2. Đặt tên dự án. Trong Mốc đo, chọn Tương đối để căn thử và xem đám mây trong hệ mô hình. GPS ảnh cần ít nhất ba tâm chụp không thẳng hàng có độ cao. Sản phẩm GPS là sơ bộ, hệ cao EXIF chưa được kiểm chứng. Muốn kiểm tra sai số độc lập, dùng GCP.
3. Trong Xử lý, chọn Tiết kiệm, Cân bằng, Chất lượng cao hoặc Tùy chỉnh. Giữ thứ tự theo tuyến bay cho bộ ảnh lớn. Ghép tất cả cặp tăng nhanh theo số ảnh. Tiêu cự tính bằng pixel theo ảnh gốc. Để 0 khi không có hiệu chuẩn. Chỉ nhập tiêu cự cố định khi dùng ảnh đã khử méo phù hợp.
4. Bấm Chạy COLMAP. Lần đầu chọn nơi lưu. Mỗi lần đổi dữ liệu sẽ lưu bản dự án mới trong thư mục có đuôi .ovfly. Đợi chạy lần lượt, hoặc bấm Dừng và chạy lại. Nhật ký tiến độ cho biết bước đang làm. Mô hình căn ảnh và cặp chiều sâu đã hoàn tất có thể được dùng lại sau kiểm tra. Nếu dung lượng thấp, chuyển cả thư mục dự án sang ổ còn trống. Bộ nhớ đệm tính toán nằm trong .openviet-flycam/work thuộc hồ sơ người dùng. Chỉ dọn bộ nhớ đệm khi ứng dụng đã đóng và không cần chạy tiếp.
5. Trong Kết quả, kéo để xoay đám mây, cuộn để phóng, nhấp đúp để đặt lại. Ô vàng là camera. Trên bình đồ, bấm các đỉnh để đo. Đường đo là tổng chiều dài các đoạn liên tiếp. Diện tích tự khép kín. Đo chỉ để tham khảo theo độ phân giải và chất lượng ảnh.
6. Chọn Mở thư mục kết quả. Từng lần chạy tạo thư mục .ovresult riêng trong dự án. Giữ chung model.obj, model.mtl và texture.png để đọc mô hình có phủ ảnh. Đọc report.json để xem cấu hình, chỉ số ảnh từ 0, mức phủ, sai số và cảnh báo. Mở lại bằng Mở dự án rồi Mở kết quả, chọn đúng thư mục gốc mỗi lần. Ảnh gốc không bị ghi đè.

## Mốc khống chế và điểm kiểm

Chọn WGS84/UTM đúng múi bắc EPSG 32601–32660 hoặc nam 32701–32760. Ví dụ 32648 là múi 48 bắc. Tất cả mốc phải cùng hệ tọa độ và hệ cao, đơn vị mét. Khai báo hệ cao để ghi vào báo cáo. Ứng dụng không tự chuyển hệ cao. Thêm từng mốc hoặc nhập tệp CSV có hàng tiêu đề id,role,x,y,z. Ví dụ định dạng dưới đây dùng số giả.

id,role,x,y,z
M01,control,500000,1200000,50
K01,check,500010,1200010,52

Dùng tối thiểu ba mốc control không thẳng hàng, phân bố khắp khu vực, và tối thiểu một điểm check độc lập. Mỗi mã chỉ gồm chữ Latin không dấu, số, dấu gạch ngang và gạch dưới. Chọn mốc và bấm đúng vị trí trên ít nhất hai ảnh đã căn có giao hội tốt. Bấm lại để đổi vị trí. Dùng + để phóng lớn. Không dùng điểm kiểm để khớp. Khi sai số kiểm RMSE ngang hoặc đứng vượt 0,5 m hay một điểm lệch 3D quá 1 m, chỉ giữ báo cáo chẩn đoán. Các ngưỡng này phục vụ kiểm tra quy trình, không phải chuẩn nghiệm thu địa chính.

## Xuất bản bản đồ WebP

Chọn hệ GPS hoặc GCP và bật Ảnh trực giao trước khi chạy. Tại Kết quả, chọn WebP và S3. Điền vùng, bucket, thư mục riêng, URL gốc HTTPS phục vụ chính bucket và khóa có quyền ghi, đọc thông tin tệp. Với dịch vụ S3 tương thích, điền endpoint HTTPS và chọn địa chỉ dạng đường dẫn nếu dịch vụ yêu cầu. Cần hỗ trợ kiểm tra tệp chưa có, ghi có điều kiện, Content-MD5 và metadata. Tài khoản hạn chế có thể nhận 403 khi kiểm tra khóa chưa có. Chỉ cấp quyền theo phạm vi cần thiết. Không nhập thông tin mật vào URL.

Chọn zoom, chất lượng, rồi bấm Xuất bản WebP lên S3. Máy tạo ô 256 × 256 theo XYZ Web Mercator, tải ô và map.json trước, cập nhật index.html sau. Địa chỉ xem là URL gốc cộng thư mục và /index.html. Không tự đổi chính sách công khai. Phải có sẵn CDN hoặc dịch vụ đọc tệp HTTPS. Ghi vào kho thành công không chứng minh người khác mở được địa chỉ. Trang web có thể tiết lộ vị trí, hãy kiểm tra quyền của đích trước khi bấm. Không gửi ảnh gốc hoặc báo cáo. Thử lại cùng cấu hình sẽ kiểm tra và tái sử dụng ô đã tải. Bản cũ còn trong kho cho tới khi quản trị viên xử lý.

## Phạm vi kiểm chứng

Chương trình không đặt hạn ngạch tổng số ảnh hoặc kích thước dự án. Khả năng thực tế phụ thuộc RAM, đĩa, độ phân giải, độ phủ và đặc tính COLMAP. RAM là ngân sách dự kiến, không phải trần cưỡng chế. Ảnh rất lớn còn chịu giới hạn giải mã của thư viện. Bộ khớp cho mỗi mốc chọn 64 tia trải đều khi có nhiều dấu hơn. Mỗi ô bình đồ dùng một nhóm camera gần nhất. Lưới là bề mặt địa hình 2,5D. Không có mặt dưới hoặc mô hình vật thể mọi hướng. DTM ước tính không thay phép đo đất dưới tán. Không có chứng nhận đo đạc, tăng tốc CUDA hoặc cam kết tương đương mọi tính năng Metashape.

## Dựng lại trong môi trường phát triển

Dùng checkout Framework có SPEC 030. Đặt mã OpenVietGis tại ../gis theo research.md. Dựng tools/flycam bằng cargo build --locked và thêm --target x86_64-pc-windows-gnu cho bản Windows. Biến FLYCAM_KERNEL dùng trong kiểm thử trỏ tới bản cùng hệ điều hành. Cài requirements.txt trong môi trường Python 3.12 riêng. Chạy scripts/verify-flycam.mjs từ gốc sau khi chuẩn bị phụ thuộc theo docs/spec-gate.md. Dùng e2e/flycam.desktop.mjs với FLYCAM_ELECTRON trỏ đến Electron 45.7.0 trong môi trường desktop kiểm thử riêng.

Dùng package_windows.py với ba tham số là thư mục tài nguyên, tệp kernel Windows và thư mục đầu ra mới. Tài nguyên gồm electron-v45.7.0-win32-x64.zip từ Electron Releases, python.zip từ bộ nhúng CPython 3.12.10 x64 và wheels/ từ requirements.txt cho Windows x64 CPython 3.12, gồm colorama. Không đóng gói dữ liệu khách hàng, khóa, bộ nhớ đệm và dự án thử.
