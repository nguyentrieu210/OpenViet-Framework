# OpenViệt Flycam · Windows x64 · Bản thử nghiệm

## Mở ứng dụng

Giải nén toàn bộ OpenViet-Flycam-Windows-x64.zip vào thư mục riêng có quyền ghi. Mở OpenViet-Flycam.exe bên trong. Giữ nguyên thư mục resources. Bộ xử lý ảnh ngoại tuyến đã có sẵn. Không cần cài Python, máy chủ web hay gói GPU. Bản thử chưa ký mã. So SHA-256 với tệp đi kèm trước khi dùng.

## Thử nhanh

Bấm Mở dự án, chọn cả thư mục Du-an-mau.ovfly bên cạnh ứng dụng. Nhấn Tiếp tục rồi Căn ảnh, Tạo DEM, Tạo Ortho và Xuất sản phẩm. Hoặc chọn Chạy tự động. Tám ảnh tổng hợp có sẵn mốc để thử xem 3D, bình đồ và đo khoảng cách. Giải nén vào nơi bạn có quyền ghi.

## Chọn bộ xử lý

Vào bước 2 Căn ảnh → Hiệu năng → Bộ xử lý. Tự động ưu tiên CUDA rồi OpenCL rồi CPU. NVIDIA CUDA tìm và ghép điểm. GPU phổ thông dùng OpenCL để ghép điểm trên card có trình điều khiển và trình biên dịch phù hợp, kể cả Intel và AMD. CPU + GPU tìm điểm trên CPU và ghép bằng CUDA hoặc OpenCL. Chỉ CPU bỏ qua dò thiết bị khi chạy. Dựng chiều sâu, DEM, Ortho và xuất dùng CPU.

Nếu trình điều khiển hoặc ghép điểm gặp lỗi, ứng dụng thử lại bằng CPU. Xem thiết bị thực tế và thông báo dùng lại mô hình ở Kết quả. Khi chỉ căn lại với bộ đệm hợp lệ, ứng dụng kiểm tra dung lượng dự phòng tối thiểu 128 MiB trên mỗi ổ liên quan. Lần căn mới vẫn cần chỗ cho các ảnh đã thu nhỏ và dữ liệu trung gian.

## Dự án đầu tiên

1. Chọn ảnh hoặc Chọn thư mục. Khi chọn thư mục, ứng dụng xếp theo đường dẫn và số trong tên ảnh. Thêm từng đợt nếu cần giữ thứ tự riêng. Dùng JPEG cùng máy ảnh, cùng kích thước, gần thẳng đứng và chồng phủ. Kiểm tra số ảnh đọc được, bản trùng và ảnh hỏng. Chọn Tiếp tục.
2. Căn ảnh. Mặc định Cân bằng. Khi có đủ vị trí GPS và độ cao, ứng dụng chọn bản đồ sơ bộ. Có thể chọn Mốc đo để dùng điểm khống chế và điểm kiểm. Ảnh thiếu tọa độ vẫn có thể dựng 3D trong hệ tương đối. Lần đầu chọn nơi lưu dự án. Sau khi căn, kéo để xoay, cuộn để thu phóng, nhấp đúp để đặt lại. Ô vàng là camera.
3. Tạo DEM khi đã định vị. Xem Bề mặt và Địa hình. Lớp địa hình chỉ là ước tính từ những gì ảnh nhìn thấy.
4. Tạo Ortho để ghép bình đồ trực giao. Bấm các đỉnh trên bình đồ để đo. Đường đo là tổng các đoạn liên tiếp. Diện tích tự khép kín.
5. Xuất sản phẩm. Mở thư mục kết quả hoặc bấm tệp để lưu riêng. Giữ chung model.obj, model.mtl và texture.png. Với bình đồ đã định vị, dùng WebP và S3 để xuất bản web. dsm.tif, dtm.tif và ortho.tif là Cloud Optimized GeoTIFF có ảnh tổng quan. DSM và DTM dùng -9999 cho ô trống. Lỗ trong vùng phủ mà mọi ô cách ô có giá trị tối đa 8 ô được nội suy; lỗ lớn hơn và vùng ngoài giữ -9999. Báo cáo ghi độ phủ trước và sau khi lấp tại dsmCoverage, dtmCoverage.

Chạy tự động dùng các sản phẩm đã chọn. Mở Nâng cao để chọn ghép theo tuyến hoặc tất cả cặp, hiệu chuẩn tiêu cự và đầu ra. Dùng Tiết kiệm cho máy ít RAM. Có thể Dừng, chạy lại và dùng lại các bước đã kiểm tra.

## Lưu ảnh liên kết

Dự án Windows mới chỉ liên kết tệp gốc. Không xóa ảnh sau khi lưu. Khi ảnh đổi vị trí hoặc chuyển dự án sang máy khác, chọn Mở dự án rồi chọn thư mục trực tiếp chứa ảnh khi được hỏi. Có thể chọn nhiều thư mục. Mã kiểm tra phải khớp kể cả khi tên ảnh đổi. Nếu đã sửa nội dung, khôi phục ảnh gốc hoặc tạo dự án mới.

Mỗi lần thay đổi dữ liệu và lưu sẽ tạo một phiên bản .ovfly. Mỗi lần xử lý có thư mục .ovresult riêng. Chọn Mở dự án trước Mở kết quả. Bộ đệm trong .openviet-flycam/work thuộc hồ sơ người dùng chứa ảnh đã chuẩn hóa, mô hình và chiều sâu. Bộ đệm và kết quả cần dung lượng đĩa riêng. Chỉ dọn bộ đệm sau khi đóng ứng dụng. Gói di động từ web và mẫu cũ lưu kèm ảnh.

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

Chương trình không đặt hạn ngạch tổng số ảnh hoặc kích thước dự án. Khả năng thực tế phụ thuộc RAM, đĩa, độ phân giải, độ phủ và đặc tính của bộ ảnh. RAM là ngân sách dự kiến, không phải trần cưỡng chế. Ảnh rất lớn còn chịu giới hạn giải mã của thư viện. Bộ khớp cho mỗi mốc chọn 64 tia trải đều khi có nhiều dấu hơn. Mỗi ô bình đồ dùng một nhóm camera gần nhất. Lưới là bề mặt địa hình 2,5D. Không có mặt dưới hoặc mô hình vật thể mọi hướng. DTM ước tính không thay phép đo đất dưới tán. Không có chứng nhận đo đạc, tăng tốc CUDA hoặc cam kết tương đương mọi tính năng Metashape.

## Dựng lại trong môi trường phát triển

Dùng checkout Framework có SPEC 030. Đặt mã OpenVietGis tại ../gis theo research.md. Dựng tools/flycam bằng cargo build --release --locked và thêm --target x86_64-pc-windows-gnu cho bản Windows. Bản debug chậm hơn khoảng 5 lần mỗi ô và trình đóng gói từ chối nhân lớn hơn 20 MB. Biến FLYCAM_KERNEL dùng trong kiểm thử trỏ tới bản release cùng hệ điều hành. Cài requirements.txt trong môi trường Python 3.12 riêng. Chạy scripts/verify-flycam.mjs từ gốc sau khi chuẩn bị phụ thuộc theo docs/spec-gate.md. Dùng e2e/flycam.desktop.mjs với FLYCAM_ELECTRON trỏ đến Electron 45.7.0 trong môi trường desktop kiểm thử riêng.

Dùng package_windows.py với ba tham số là thư mục tài nguyên, tệp kernel Windows và thư mục đầu ra mới. Tài nguyên gồm electron-v45.7.0-win32-x64.zip từ Electron Releases, colmap-x64-windows-cuda.zip từ bản phát hành 3.13.0 (mã SHA-256 cố định trong trình đóng gói), python.zip từ bộ nhúng CPython 3.12.10 x64 và wheels/ từ requirements.txt cho Windows x64 CPython 3.12, gồm colorama. Không đóng gói dữ liệu khách hàng, khóa, bộ nhớ đệm và dự án thử.

## Chạy trực tiếp trong Framework

Vào Flycam trên Chrome hoặc Edge gần đây qua HTTPS. Chọn các JPEG cùng kích thước có vùng chồng phủ, nhấn Tiếp tục và Căn ảnh hoặc Chạy tự động. Trình duyệt tải mô-đun tính toán cùng nguồn khi cần. Ảnh gốc ở trên máy. Không cần lưu dự án trước. Chỉ bấm Lưu dự án nếu muốn tạo thư mục gồm cả bản sao ảnh. Tải các tệp kết quả trước khi đóng trang.

Với chuyến bay mới, chọn Tiết kiệm khi căn ảnh vẫn giữ mặc định dựng dày 1.800 px và lấy màu Ortho theo ảnh gốc tối đa 3.200 px. Nếu mở kết quả cũ, vào bước 3 và chọn lại chất lượng để chạy từ điểm dày.

Web dùng colmap-wasm 0.1.0 (bản chuyển không chính thức của COLMAP 4.2.1) để tìm đặc trưng, xác minh hình học và dựng mô hình thưa. Dùng WebGPU nếu có hoặc chọn Chỉ CPU. Chế độ Tiết kiệm, Cân bằng và Chất lượng cao xử lý cạnh dài tối đa 960, 1800 và 3200 px với tối đa 1400, 2400 và 4096 đặc trưng mỗi ảnh. Không có hạn ngạch số ảnh, nhưng bộ nhớ và thời gian tính phụ thuộc trình duyệt, máy và cách ghép cặp. Chọn ghép theo tuyến với bộ ảnh lớn.

Tiêu cự bằng 0 để tự ước tính. Với ảnh bay gần thẳng đứng, trục quang học gần song song, có thể nhập tiêu cự đã hiệu chuẩn bằng pixel ảnh gốc. Web hiệu chỉnh tỉ lệ chiều sâu theo trục chung và kiểm tra phép chiếu lại. Mô hình thưa trong sparse.zip dùng hệ cục bộ và tên ảnh theo chỉ số gốc từ 0, kích thước theo ảnh xử lý. PLY dùng tọa độ đã định vị nếu đạt kiểm tra.

### Từ ảnh bay đến bản đồ

1. Chọn ảnh GPS có độ chồng phủ cao hoặc mở dự án có mốc. GPS cho vị trí sơ bộ. Với mốc đo, chọn tối thiểu ba điểm khống chế và một điểm kiểm độc lập. Sai số ngang hoặc đứng vượt 0,5 m sẽ chặn tạo bản đồ.
2. Sau **Tiếp tục**, chọn mức căn ảnh. Có thể đặt sẵn các bước sau và bấm **Chạy tự động** hoặc bấm **Căn ảnh** để xem riêng mô hình thưa.
3. **Dựng điểm dày** từ ảnh gốc với cạnh dài tối đa 640, 1.800 hoặc 3.200 px. Khớp stereo thuận nghịch cho đám mây màu cloud.ply. Có thể dừng tại đây nếu chỉ cần 3D. Mô hình tương đối cần định vị trước khi tạo bản đồ.
4. **Tạo DEM** từ lưới điểm dày. Chọn ô cơ sở 1× hoặc ô lớn hơn 2×, 4×. Kích thước tính theo cm/px hiển thị khi biết tỉ lệ. Bước này lọc bề mặt và ước tính địa hình.
5. **Tạo Ortho** trên DEM. Chọn kích thước ô màu độc lập với ô cao độ, hoặc theo ảnh gốc với cạnh dài tối đa 3.200 px. Ảnh có nhiều pixel màu hơn không làm tăng độ chính xác cao độ. Muốn đổi một bước, bấm tên bước đó trên thanh quy trình, chọn mức mới rồi bấm nút thực hiện. Chỉ các bước phụ thuộc cần làm lại.
6. **Xuất sản phẩm**. Tải dsm.tif (bề mặt), dtm.tif (địa hình ước tính), ortho.tif (bình đồ UTM) hoặc PNG. GeoTIFF cao độ dùng -9999 cho ô trống. Ortho dùng kênh alpha. Điểm lệch xa dải cao độ của mô hình đã định vị bị loại. Có thể còn lỗ trống hoặc nhiễu tại vùng nước, cây, mái nhà và vùng ít chi tiết. DTM lọc từ bề mặt nhìn thấy, không đo được mặt đất khuất dưới tán. Xem độ phủ, kích thước ô và sai số trong báo cáo. Kiểm định độc lập trước khi dùng cho đo đạc.

### Xuất WebP lên S3

Trong bước Xuất, mở **WebP và S3** sau khi tạo Ortho. Điền vùng, bucket, thư mục riêng, URL gốc của trang web và khóa tạm thời chỉ có quyền cần dùng. Với kho tương thích S3, nhập endpoint HTTPS hỗ trợ SigV4 và ghi có điều kiện. Cần quyền đọc và ghi đối tượng trong thư mục, cùng quyền xác định tệp chưa tồn tại (HEAD trả 404). Cấu hình quyền xem trên máy chủ hoặc CDN riêng. Ứng dụng không đổi chính sách truy cập.

Mở **Cấu hình CORS của kho S3** và ghép quy tắc hiển thị vào cấu hình hiện có của bucket. Cho phép origin của ứng dụng gọi HEAD, PUT và đọc ETag, Content-Length, x-amz-meta-publisher, x-amz-meta-sha256. Khi tự triển khai, chỉ tài nguyên s3.worker-*.js cần connect-src đến endpoint HTTPS của kho.

Bấm **Xuất bản WebP lên S3**. Ứng dụng chuyển bình đồ thành các ô WebP XYZ 256 px trong Web Mercator, kiểm tra tệp và cập nhật index.html sau cùng. Chỉ ô bản đồ, map.json và trang xem được ghi lên kho. Khóa nằm trong bộ nhớ của phiên xuất. Dừng giữa chừng có thể để lại tệp đã tải. Dùng lại cùng cấu hình để tiếp tục. Ứng dụng không xóa các phiên bản trước.

### Tự lưu và chạy tiếp trên web

**Tự lưu trên máy** mặc định bật. Bước chọn ảnh chỉ đọc tệp. Khi bấm chạy lần đầu, trình duyệt lưu cục bộ một bản ảnh, tham số và mốc đo để có thể khôi phục sau khi khởi động lại. Chờ thông báo lưu ảnh ban đầu kết thúc trước khi đóng tab. Ảnh, điểm dày và dữ liệu trung gian có thể chiếm nhiều GiB. Có thể bỏ chọn trước khi chạy trên máy dùng chung.

Mở lại Flycam bằng cùng đường vào (Framework hoặc trang riêng), hồ sơ trình duyệt và tài khoản. Trong **Dự án trên máy này**, chọn **Chạy tiếp** hoặc **Mở kết quả đã lưu**. Khi máy tắt, tác vụ tạm dừng. Lô ảnh, phép bình sai, cặp dựng dày hoặc lượt chiếu đang dở có thể phải chạy lại. Bộ lưu không bao gồm khóa S3. Khi xuất lại, nhập khóa và cùng đích để dùng lại các ô hợp lệ.

Đóng bộ ảnh bằng nút × để xem và xóa từng bản lưu. Khi thay ảnh, mốc hoặc tham số, lần chạy kế tiếp tạo bản riêng. Dữ liệu được tách theo tài khoản trên giao diện, vẫn nằm trong hồ sơ trình duyệt kể cả khi đăng xuất. Xóa dữ liệu trang web, hết chỗ lưu hoặc kết thúc cửa sổ riêng tư có thể làm mất bản lưu. Luôn tải sản phẩm cần giữ. Khi gặp lỗi dung lượng, giải phóng bộ nhớ và chọn chạy tiếp.

### Tăng tốc dựng điểm dày

Trong **Thiết lập**, chọn **Tự động** để dùng WebGPU cho ghép điểm và tính thị sai khi thiết bị hỗ trợ. Nếu ghép trên CPU hoặc mất thiết bị GPU, bộ dựng dày dùng WebAssembly SIMD. **Chỉ CPU** bỏ qua WebGPU. Ảnh được nắn và lọc trên CPU. Các luồng chia hàng có chồng mép, vẫn giữ thứ tự điểm để chạy tiếp với bản tự lưu trước. Báo cáo ghi bộ xử lý đã dùng tại denseEngines. Khi chỉ đọc lại dữ liệu cũ, có thể không có trường này.

Mỗi lần tính sẽ tự giới hạn số luồng theo cấu hình, số hàng và bộ nhớ. Ảnh đã thu nhỏ được giữ tạm theo dung lượng cho phép để tránh giải mã JPEG lặp lại. Nếu không mở được nhiều worker thì dùng một luồng. Trình duyệt thiếu SIMD sẽ dùng đường JavaScript. Hiệu năng thực tế còn phụ thuộc thiết bị, mức tải và kích thước vùng cần dò.

Khi sửa tools/flycam/stereo.c, đặt Clang 21.1.8 và wasm-ld cùng bản trên PATH, chạy `node tools/flycam/build-stereo.mjs` từ thư mục gốc. Dùng thêm `--check` để so khớp mô-đun nhúng. Kiểm thử e2e/flycam.compute.mjs dùng SwiftShader trong môi trường cô lập để đối chiếu kết quả, gồm cả gián đoạn đọc GPU. Không dùng tốc độ thiết bị phần mềm để dự báo GPU vật lý.
