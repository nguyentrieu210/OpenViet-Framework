# Kế hoạch Flycam

## Summary
Mở rộng HostedFlycam tại điểm vào sẵn có. Tách gói dự án khỏi kết quả. Bộ xử lý độc lập chạy ngoại tuyến theo yêu cầu. Không mở cổng dịch vụ. Tải WebP qua S3 khi có lệnh riêng, kiểm tra bằng kho giả lập.

## Technical Context
React và TypeScript. Electron cô lập giao diện, chỉ cấp thao tác tệp do người dùng chọn. Thư mục dự án có danh mục và băm theo tệp. Tách ô, dùng tệp ánh xạ bộ nhớ và biên nhận tiến độ. Bộ xử lý dòng lệnh dùng PyCOLMAP và OpenCV CPU nội bộ, gọi chương trình Rust độc lập liên kết ovg-processing từ checkout OpenVietGis đã ghim. Không đưa mã AGPL vào bundle Framework. Rasterio kiểm tra và ghi GeoTIFF. Tách môi trường cài đặt và dữ liệu thử khỏi production.

Giữ báo cáo ảnh bay từ Workbench, dùng lại SHA-256 của ảnh đã đọc. Kiểm tra đường dẫn ZIP trên giao diện web, kiểm tra toàn vẹn gói và luồng tải qua HTTPS. Tách gói tải khỏi thư mục thay đổi theo phiên bản của giao diện.

## Constitution Check
Giữ một Workbench, không đổi quyền, API, danh tính hay dự án quản lý. Công cụ chỉ nhận tệp được chọn, không cài web server Python. Kiểm tra sau thiết kế giữ nguyên biên file của SPEC 006. Quy tắc SPEC 029 giữ ca EXT-03 và chạy lại bộ GIS.

## Project Structure
Ứng dụng tại apps/web/src/flycam. Bộ xử lý ngoại tuyến tại tools/flycam. Ca kiểm thử tại e2e/parity, scripts và tools/flycam. Chạy với Python môi trường riêng và FLYCAM_KERNEL trỏ tới bản dựng Rust. Chỉ dùng ảnh tổng hợp.

Verification: node scripts/verify-flycam.mjs

## Bổ sung hướng dẫn Windows
Đọc tuần tự, so mã băm và giải mã từng JPEG khi nhập hoặc mở lại. Tách lỗi EXIF khỏi khả năng dựng ảnh. Kiểm tra lại ảnh trong tiến trình tính. Duy trì chỉ số gốc cho mốc và báo cáo. Tạo ảnh thu nhỏ theo vùng nhìn. Dùng cảnh tổng hợp của bộ thử để tạo dự án mẫu trong gói Windows. Kiểm tra riêng trình duyệt, ứng dụng Electron và nội dung gói Windows.

## Ảnh liên kết
Liên kết Windows lưu riêng tại hồ sơ người dùng theo SHA-256 bản dự án. Không nhận đường dẫn từ nội dung dự án. Mở lại xác minh từng tệp và cho người dùng chọn thư mục mới nếu không còn liên kết. Dùng đường ống riêng truyền danh sách đã duyệt tới bộ xử lý. Chỉ chế độ di động trên trình duyệt lưu kèm ảnh. Kiểm chứng với dữ liệu có dấu và đổi tên tệp. Theo dõi phần mở rộng bằng ma trận đối chiếu.

## Năm bước
Bộ xử lý nhận chế độ từ giao diện. Căn ảnh không dựng địa hình. DEM tạo DSM và DTM từ dữ liệu đã định vị. Ortho dùng bộ đệm khớp ảnh và chiều sâu, dựng lại bề mặt trên cùng lưới và xuất kèm lớp cao độ. Cấu hình không đổi thì giữ nguyên dự án. Tách lần chạy và kiểm tra nguồn ở mọi bước. Ảnh thiếu GPS vẫn xem được mô hình tương đối. Cho xem sản phẩm sẵn có và tải ở bước cuối. Xử lý JPEG nhiều khung bằng khung đầu và thử bộ giải mã thứ hai nếu bộ đọc đầu tiên thất bại.

Với 176 tệp JPEG nhiều khung giả lập 5472 × 3648, trình chọn thư mục trên máy thử trả ảnh 0089 trước ảnh 0000. Sắp theo đường dẫn tương đối và thứ tự số trong tên cho từng thư mục vừa thêm. Chọn tệp riêng và mở dự án cũ phải giữ thứ tự có sẵn, đặc biệt với dự án đã đánh dấu.

Bộ thử trộn ảnh trùng và JPEG lỗi sau khi xếp thư mục tạo một cặp rộng 800 px, thị sai bắt đầu 556 với 304 mức. Khoảng kết thúc 860 vượt bề rộng và gây giá trị kích thước âm khi cấp phát. Từ chối cặp không còn vùng hợp lệ cho cửa sổ khớp theo cả hai hướng. Tiếp tục các cặp còn lại. Nếu không có cặp đủ vùng chung, dừng với thông báo kiểm tra độ chồng phủ.

## Chọn thiết bị khi căn ảnh
Dùng bản CUDA Windows x64 3.13.0 đồng phiên bản với thư viện đọc cơ sở dữ liệu. Khóa SHA-256 trước khi giải nén. Phối hợp cho phép trích đặc trưng trên CPU và ghép trên GPU. Với OpenCL tính láng giềng gần nhất theo khối, lọc tỉ lệ và kiểm tra chéo, xác minh hình học bằng bộ xử lý cục bộ. Chỉ chọn GPU do trình điều khiển cung cấp. Kiểm chứng riêng qua thiết bị OpenCL phần mềm trong môi trường thử. Khi không có GPU hoặc khi lỗi, chạy CPU và nêu rõ trong báo cáo. Kiểm tra dung lượng theo bước và mô hình đã xác minh khi chỉ căn lại.

## Xử lý trong Framework
Nạp colmap-wasm 0.1.0 theo yêu cầu, dùng worker cho đặc trưng và bình sai, WebGPU hoặc CPU cho khớp SIFT. Không sao chép thư mục ảnh khi chạy. Dùng lại mô hình trong phiên cho DEM và Ortho, hủy khi ảnh hoặc tham số đổi. Định vị bằng phép đồng dạng 3D theo GPS hoặc mốc đo, tách điểm kiểm độc lập. Chiếu ngược ảnh theo bề mặt dựng dày lên lưới UTM. Ghi rõ độ chính xác và nguồn độ cao. Kiểm tra dự phòng CPU, lỗi điểm kiểm 5 m và không phát sinh tải ảnh lên mạng.

## Dựng dày, DEM, Ortho và S3 trong trình duyệt
Chọn các cặp có đường đáy và vùng chung phù hợp. Nắn ảnh theo hình học camera, so khớp Census hai chiều, ước lượng thị sai dưới pixel và chiếu ngược thành điểm 3D. Chạy worker, xử lý từng cặp và theo dải, lưu PLY nhị phân thành các khối, hợp nhất cao độ theo lưới. Chọn kích thước ô theo độ phân giải mặt đất và bộ nhớ, lọc nhiễu, ước tính mặt đất, chiếu ngược ảnh theo DSM. Dùng lại kết quả trong phiên. Mô hình tương đối chỉ xuất 3D.
Chỉ gửi bình đồ đã kiểm tra cho worker S3. Dùng SigV4, HEAD và PUT có điều kiện, phân phiên bản theo nội dung, kiểm tra đối tượng trước khi chuyển trang xem. Kiểm tra CORS và chữ ký trên đích HTTPS mô phỏng, không dùng khóa hay dữ liệu người dùng.

## Phục hồi sau gián đoạn
IndexedDB với giao dịch ghi nghiêm ngặt cho dữ liệu và mốc cùng lúc, chỉ giữ ảnh trong bộ nhớ trang đến lúc chạy. ID riêng cho từng bộ dữ liệu, khóa theo tác vụ giữa các tab, kiểm tra chủ sở hữu. Lưu ma trận dạng số, dải điểm nhị phân theo cặp và vùng ảnh ghép đã chiếu. Lắp lại phần đã lưu, loại dữ liệu trung gian khi đã có sản phẩm thay thế. Kiểm thử bằng hồ sơ Chromium tạm, khởi động lại tiến trình và đối chiếu mã băm.

## Tính thị sai song song
Nén Census và độ sáng vào một từ 32 bit. Ghép trong dải có biên chồng lấn, gom theo đúng thứ tự trước bước lọc và tạo điểm. Dùng WebGPU Compute khi có, WASM SIMD với worker độc lập và dự phòng JavaScript. Không cần SharedArrayBuffer. So sánh chi phí và kết quả trên i7 với tệp tổng hợp, giữ bộ kiểm thử dừng và phục hồi.

## Mở thư mục kết quả
Khi chọn nhầm kết quả sau bước Căn ảnh, giữ nguyên bước, mô hình và dự án tự lưu cho tới khi xác minh đủ tệp. Trên web chỉ đưa báo cáo và sản phẩm đã đối chiếu SHA-256 vào trình xem. Băm tệp lớn theo khối 8 MiB như khi tạo sản phẩm. Kiểm tra từ chối tệp thiếu, sai mã, lưới không hợp lệ và bản đồ không đạt mốc. Thử một thư mục có ảnh xem trước từ lần chạy khác, kiểm tra không hiện ảnh thừa và tiếp tục tạo DEM sau lần mở lỗi.

## Cấu hình từng bước web
Dùng các thông số camera đã căn, đổi tỉ lệ tiêu cự và điểm chính theo kích thước ảnh dựng dày. Đọc lại kích thước JPEG khi bản lưu cũ thiếu thông tin. Chiếu màu bằng nội suy song tuyến tính trên từng ảnh nguồn, giữ nguyên ô thiếu cao độ. Gộp các mẫu cao độ hợp lệ theo ô DEM và chiếu màu từ ảnh lên lưới Ortho riêng. Lưu lựa chọn cùng phiên bản công việc. Chỉ bỏ mốc phụ thuộc khi đổi cấu hình. Kiểm tra bằng điều khiển thật trong Chromium, đọc GeoTIFF độc lập và đối chiếu mã băm trước và sau khôi phục.
