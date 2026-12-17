# Feature Specification · OpenViệt Flycam

Ngày 15/12/2026 · SPEC 030 · Ứng dụng desktop trong OpenViệt, xử lý ảnh hàng không RGB theo quy trình tham khảo [Metashape Professional](https://www.agisoft.com/features/compare/). Kế thừa SPEC 006 và yêu cầu FR-074 của SPEC 029.

## User Scenarios & Testing

### User Story 1 – Lập dự án ảnh (P1)

Người bay gom ảnh từ nhiều lượt, tìm ảnh trùng, kiểm tra tọa độ và xem điểm chụp trước khi tốn thời gian xử lý. Nạp một bộ có bản sao đổi tên, hai ảnh cùng tên khác nội dung, ảnh hỏng, thiếu GPS và sai hệ. Mỗi hàng chỉ rõ lý do được giữ hay loại. Mở lại dự án sau khi đóng phải giữ ảnh, thiết lập và dấu đo. Chuyển điểm sang GIS theo lệnh của người dùng, không ghi lên dự án quản lý.

### User Story 2 – Căn ảnh và khống chế (P1)

Kỹ thuật viên chọn mức chi tiết, chạy căn chỉnh tự động trên ảnh chồng phủ, xem vị trí máy, điểm liên kết, sai số và danh sách ảnh không căn được. Với tọa độ máy đủ tốt có thể định vị sơ bộ. Với mốc đo, nhập tọa độ theo mét và đánh dấu trên nhiều ảnh. Điểm kiểm tra được giữ riêng để phát hiện sai số. Dịch riêng tọa độ điểm kiểm phải làm báo cáo xấu đi mà không dịch mô hình.

### User Story 3 – Dựng địa hình, xem và bàn giao (P1)

Người lập bản đồ tạo đám mây dày, bình đồ ảnh, mô hình bề mặt, địa hình ước tính và lưới có phủ ảnh từ cùng bộ đã căn. Kiểm tra bằng xem trước, xoay 3D và đo. Xuất từng sản phẩm kèm báo cáo. Người nhận mở lại bằng công cụ độc lập, xác minh hệ tọa độ, hướng, vùng trống và sai số. Có thể dừng, làm lại hoặc chạy liên tiếp từ ảnh đến sản phẩm.

### User Story 4 – Vận hành Windows và hiệu năng (P1)

Sau khi giải nén trên Windows x64, mở ứng dụng mà không phải cài Python hay COLMAP riêng. Ở máy ít RAM chọn tiết kiệm và chạy thử căn ảnh. Trên máy mạnh chọn chất lượng cao và xuất riêng sản phẩm cần dùng. Sau khi bị gián đoạn, tiếp tục từ trạng thái hợp lệ. Mở một bộ vượt 64 ảnh và 512 MiB mà không sửa cấu hình ẩn.

### User Story 5 – Phát hành bản đồ web (P1)

Quản trị viên cấu hình đích S3 tương thích một lần. Người có quyền ghi đích bấm một nút trên sản phẩm địa lý đã đạt kiểm tra để công bố bản đồ có thu phóng và dịch chuyển. Nếu thiếu quyền, mất mạng hoặc dừng giữa chừng, bản đang dùng vẫn truy cập được. Thử lại không tạo hai bản chính và không cần tải lại các ô còn nguyên.

### Edge Cases

Thiếu ảnh chung, ảnh trắng, tệp bị sửa, trùng mã mốc, mốc thẳng hàng, thiếu tia, độ cao không rõ hệ, điểm kiểm sai, mất bộ xử lý, hết dung lượng và hủy giữa chừng đều có trạng thái riêng hoặc lỗi có hướng xử lý. Không biến dữ liệu thiếu thành điểm gốc hay mặt phẳng giả. Không ghi đè ảnh gốc hoặc báo thành công với kết quả dở dang.

## Requirements

### Functional Requirements

- **FR-001** Mở cùng ứng dụng Flycam trong Workbench. Nhập nhiều JPEG theo đợt. Xem ảnh, thông tin EXIF, lọc trạng thái, duyệt bàn phím, thống kê và đối chiếu trùng bằng nội dung. Giữ ảnh thiếu GPS cho căn ảnh. GeoJSON và GIS chỉ nhận điểm WGS84 hợp lệ duy nhất theo ảnh.
- **FR-002** Đặt tên, chọn cấu hình xử lý, lưu và mở dự án gồm ảnh, mốc, thiết lập. Kiểm tra phiên bản, số lượng, kích thước, định danh ảnh và tính toàn vẹn. Mọi tệp ở máy người dùng cho đến khi chủ động xuất bản sản phẩm WebP. Đóng phiên xóa trạng thái trong bộ nhớ. Thay đổi đầu vào làm mất hiệu lực kết quả cũ.
- **FR-003** Tìm điểm chung, ghép và tối ưu camera từ nội dung ảnh, báo số máy căn được, máy bị loại, số điểm và sai số chiếu lại. Cho phép chỉ căn ảnh hoặc chạy cả chuỗi. Không cần GPS để dựng hệ tương đối.
- **FR-004** Cho nhập và sửa mốc bằng bảng hoặc CSV. Chọn vai trò khống chế hoặc kiểm tra, đánh dấu và bỏ dấu trên từng ảnh. Bảng mốc phân cách bằng dấu phẩy, chấm phẩy hoặc tab, có thể có dòng tiêu đề đặt tên cột theo thứ tự bất kỳ (id, role, x|e|lon, y|n|lat, z|h, σ tùy chọn); lỗi nêu số dòng. Bộ mốc ghi hệ tọa độ và loại độ cao (elipxoit hoặc chuẩn): WGS84 4326, VN-2000 4756, các múi VN-2000 (3405, 3406, 5896–5899, 9205–9218) hoặc WGS84/UTM. Phép khớp trên trình duyệt chỉ nhận WGS84/UTM và hệ cao đã khai báo; VN-2000 và tọa độ địa lý chỉ dùng cho bước “Tối ưu camera” trên bản desktop (OpenVietGis SPEC 096). Dự án lưu trước đó mở lại không đổi. Tính phép khớp từ ít nhất ba mốc khống chế không thẳng hàng, mỗi mốc có ít nhất hai tia. Ít nhất một điểm kiểm độc lập. Báo phần dư, RMSE ngang và đứng, mốc bị loại. Không đạt ngưỡng phải dừng xuất sản phẩm định vị và giữ chẩn đoán.
- **FR-005** Khi không dùng mốc, cho phép định vị sơ bộ bằng tâm chụp kèm độ cao khi đủ dữ liệu hoặc giữ hệ tương đối. Hiện rõ đơn vị, nguồn định vị và giới hạn về độ cao. Không tự gắn hệ bản đồ cho mô hình tương đối.
- **FR-006** Tái tạo chiều sâu bằng nhiều cặp ảnh, lọc điểm không hợp lệ và xuất đám mây màu PLY. Tạo DSM, DTM ước tính có cảnh báo về tán cây, ảnh trực giao theo bề mặt và lưới tam giác phủ ảnh OBJ. Chỉ xuất raster địa lý khi có hệ quy chiếu. Ghi đúng ô trống và độ phân giải.
- **FR-007** Xem điểm và camera trong không gian ba chiều có xoay và thu phóng, xem ảnh trực giao và lớp độ cao, đo khoảng cách và diện tích trên bình đồ. Tải riêng từng sản phẩm và báo cáo quy trình có thông số, chất lượng, nguồn và cảnh báo.
- **FR-008** Hiển thị tiến độ từng bước, dừng, báo lỗi, chạy lại không ghi đè. Chỉ đọc kết quả đúng dự án và lần chạy. Không tự tải tệp lên mạng, không tự chạy lệnh từ tệp, không ghi vào dự án GIS quản lý. Có hướng dẫn khi bộ xử lý chưa sẵn sàng.

- **FR-009** Không áp hạn ngạch ảnh, tổng byte hoặc giới hạn theo gói đăng ký. Đọc tệp tuần tự hoặc theo nhóm, điều chỉnh tài nguyên, tách ô sản phẩm và khôi phục từ bước hoàn tất. Kiểm tra nguồn, thông số, sản lượng đĩa dự kiến và tài nguyên trước khi dùng lại. Dừng có thông báo cụ thể khi không đủ, không cắt bộ ảnh âm thầm.
- **FR-010** Có Tiết kiệm, Cân bằng, Chất lượng cao và Tùy chỉnh. Mức chọn có tác động đo được tới cạnh ảnh tính toán, số luồng, ngân sách RAM và độ phân giải bề mặt. Chọn ghép cặp theo tuyến hoặc toàn bộ, chỉ căn hoặc chạy chuỗi, bật tắt xuất từng sản phẩm phụ thuộc. Ghi tham số thực vào báo cáo. Duy trì chế độ CPU, không công bố tốc độ GPU khi chưa đo trên phần cứng thực.
- **FR-011** Người dùng web có đường tải trực tiếp gói Windows x64 và tệp SHA-256. Gói gồm giao diện dùng chung, COLMAP, bộ xử lý, hướng dẫn tiếng Việt, thông báo giấy phép và SHA-256. Mở ứng dụng không yêu cầu máy chủ hoặc kết nối mạng. Từ giao diện chọn thư mục, xử lý, hủy, xem lỗi và mở kết quả. Không yêu cầu người dùng thực thi lệnh cho quy trình thông thường.
- **FR-012** Cấu hình S3 riêng theo người dùng máy, gồm endpoint HTTPS hoặc mặc định AWS, region, bucket, prefix, chế độ địa chỉ, URL web và thông tin xác thực. Không ghi bí mật vào dự án, nhật ký hoặc tệp web. Chỉ lưu bí mật khi có bảo vệ của hệ điều hành, hỗ trợ nhập lại và xóa cấu hình. Không thay ACL, chính sách hoặc bật công khai bucket.
- **FR-013** Một nút xuất bản bình đồ đã định vị tạo tháp XYZ Web Mercator 256 px, WebP có alpha, siêu dữ liệu phạm vi và mức zoom, trình xem web tự chứa có kéo và phóng. Cho chọn chất lượng WebP và dải zoom. Hiển thị tiến độ, đích và URL. Không tự gửi ảnh nguồn, dữ liệu mốc, mô hình hoặc tệp dự án.
- **FR-014** Tách từng lần xuất bản theo nội dung. Tải và xác minh sản phẩm trước khi chuyển trang hiện hành. Thử lại dùng lại ô đã kiểm tra. Tránh ghi đè khi có thay đổi đồng thời. Xử lý từ chối truy cập, gián đoạn, hủy, ảnh không có hệ và kết quả không đạt. Tách trạng thái ghi kho khỏi xác nhận truy cập URL web.

- **FR-015** Tổ chức không gian làm việc trên máy tính với cây dự án, khung xem giữa và dải ảnh thu nhỏ. Năm bước Chọn ảnh → Căn ảnh → Tạo DEM → Tạo Ortho → Xuất. Mỗi bước có nút thực hiện và xem sản phẩm riêng. Hỗ trợ chạy tự động. Dùng hệ màu và điều khiển chung với web. Chọn được cả thư mục. Sắp xếp theo số trong tên tệp khi nhập thư mục, giữ nguyên thứ tự khi thêm từng tệp. Tách cấu hình nâng cao. Trước khi chạy trên Windows, đếm JPEG khác nhau đọc được, chỉ rõ ảnh trùng, ảnh hỏng và lượng còn thiếu, tách kiểm tra chồng phủ sang bước căn ảnh. Có bộ mẫu ngoại tuyến và lỗi dễ hiểu, không hiện tên bộ máy hay chuỗi lỗi giao tiếp nội bộ.

- **FR-016** Trên Windows, nhập và lưu dự án chỉ liên kết tệp gốc. Không sao chép toàn bộ ảnh sang dự án hay ghi đè bản gốc. Mở lại giữ đường dẫn, mốc và thứ tự. Khi ảnh di chuyển cho chọn lại nguồn và đối chiếu nội dung. Chặn nguồn đã sửa. Duy trì khả năng đọc dự án di động đời trước và các dẫn xuất tạm cho căn ảnh.
- **FR-017** Dùng ma trận đối chiếu Metashape Professional tại [metashape.md](metashape.md) cho trải nghiệm máy tính và các năng lực chuyên môn mở rộng. Mỗi dòng cần dữ liệu và bằng chứng riêng. Không công bố tương đương nếu còn thiếu.

- **FR-018** Ở bước Căn ảnh cho chọn tự động, chỉ CPU, NVIDIA CUDA, GPU OpenCL hoặc phối hợp CPU + GPU. Tự dò thiết bị từ trình điều khiển cục bộ. Cấu hình cũ dùng mặc định tự động. Không nhận chương trình, đường dẫn thực thi hoặc mã từ dự án. Khớp điểm phải qua kiểm định hình học, định vị và điểm kiểm như chế độ CPU.
- **FR-019** Cho biết thiết bị và công đoạn thực hiện trong báo cáo. Khi thiếu trình điều khiển, lỗi khởi tạo hoặc khớp trên GPU thất bại, thông báo và thử lại trên CPU bằng dữ liệu sạch. Lệnh dừng phải kết thúc cả tiến trình con. Phân biệt tính mới với dùng lại bộ đệm đã xác minh. Tách bộ đệm theo thuật toán sử dụng. Giữ bước dựng chiều sâu và xuất trên CPU.

### Key Entities

Dự án chứa nhóm ảnh cùng máy, mốc đo, quan sát theo ảnh và cấu hình. Mỗi lần xử lý tham chiếu đúng bản dự án và tạo một báo cáo cùng các sản phẩm có hệ quy chiếu xác định.

## Success Criteria

### Measurable Outcomes

- **SC-001** Bộ năm tệp của EXT-03 tạo đúng hai điểm. Lưu và mở lại giữ nguyên từng ảnh và dấu đo. Tệp sai bị từ chối mà không làm mất phiên. Không có yêu cầu tải ảnh lên dịch vụ.
- **SC-002** Trên cảnh thử có bề mặt nhiều độ cao và ít nhất sáu ảnh chồng phủ, căn được ít nhất 80% máy, tối thiểu 100 điểm liên kết, sai số chiếu trung bình dưới 2 px và trên 1.000 điểm dày. Thiếu chồng phủ phải báo thất bại.
- **SC-003** Với bộ mốc tổng hợp chuẩn, sai số kiểm ngang và đứng mỗi loại không quá 0,5 m. Dịch mốc kiểm 5 m phải trượt. Không đổi phép khớp. Ảnh thiếu tọa độ vẫn có thể tham gia.
- **SC-004** Mở độc lập PLY, OBJ và các GeoTIFF, xác nhận số điểm, mặt, màu, tọa độ, kích thước lưới, vùng có dữ liệu và ô trống. Đo hình chữ nhật 3 × 4 m cho 12 m², đường chéo 5 m với sai số dưới 0,01 m.
- **SC-005** Từ Flycam thực hiện một vòng nhập, xử lý, mở kết quả và tải sản phẩm. Thử hủy, nhập nhầm kết quả, đổi tham số, chạy lại, chuyển GIS và quay về. Không có sản phẩm hợp lệ giả, không mất ảnh nguồn.

- **SC-006** Thử dự án vượt đồng thời hai mốc cũ, theo dõi lượng đọc và RAM. Thử bốn cấu hình, hai kiểu ghép, đầu ra tùy chọn, thiếu đĩa, dừng rồi tiếp tục có và không đổi nguồn. Không công bố quy mô chưa đo.
- **SC-007** Kiểm tra gói Windows, kiến trúc tệp thực thi, thư viện, mã băm, khởi động và luồng ứng dụng. Ghi riêng bằng chứng kiểm thử trên hệ điều hành đích, lớp tương thích và môi trường phát triển.
- **SC-008** Trên kho thử độc lập, một lần bấm xuất bản cho ra một đường dẫn mở được. Đọc bằng trình duyệt, giải mã WebP, so phạm vi, mức zoom, màu và vùng trong suốt. Gây lỗi 403, gián đoạn, ghi đồng thời và thử lại. Trang cũ giữ nguyên khi lỗi, không có ảnh gốc hoặc khóa trong đối tượng đã phát hành.

- **SC-009** Hai ảnh khác nhau, một bản sao đổi tên và một JPEG hỏng không được phép chạy. Thêm ảnh thứ ba hợp lệ thì cho chạy. Trên ứng dụng máy tính chạy bộ mẫu qua giao diện, thử dừng, chạy lại, xem mô hình và bình đồ, xuất thử WebP. Kiểm tra giao diện và báo cáo không hiện tên bộ máy.

- **SC-010** Chọn ảnh ở thư mục khác ổ dự án hoặc thư mục có dấu, lưu, đổi tham số và mở lại trên desktop. Không có images/N.jpg mới, tệp gốc bất biến. Kiểm tra di chuyển, sửa nội dung, tệp dự án không tin cậy, mở dự án đời trước và chạy bằng liên kết.
- **SC-011** Chỉ chấp nhận tương đương đầy đủ khi mọi mục của ma trận đối chiếu có kiểm thử thành công với dữ liệu đại diện và được kiểm tra trên Windows.

## Assumptions

Báo cáo kiểm tra ảnh bay theo WGS84 và phép khớp 2D trên từng ảnh được giữ riêng với kết quả khống chế 3D. Bản này tập trung vào nhóm ảnh khảo sát RGB chồng phủ, một camera kiểu khung hình, chụp gần thẳng đứng. Dùng CPU và bộ xử lý cài tại máy có ảnh. Không đặt trần tổng số ảnh, dung lượng dự án hoặc số lần chạy. Giới hạn phần cứng, độ phủ, định dạng và bằng chứng đo được phải được thông báo trung thực. Không xác nhận độ chính xác địa chính, không chứng nhận tương đương mọi dòng máy, cảm biến nhiệt, đa phổ, LiDAR, cụm máy hoặc toàn bộ Metashape. Đo mốc thực địa và lựa chọn hệ cao do người khảo sát chịu trách nhiệm.

### Nghiệm thu giao diện ưu tiên

- **SC-012** Bấm tuần tự 5 bước trong dự án thử có mốc. Sau căn có camera, sau DEM có lưới độ cao và chưa có ảnh trực giao, sau Ortho có bình đồ, sau Xuất mở được tệp và báo cáo. Mở lại cả dự án phiên bản 1 và 2. Không hiển thị thành công giả cho ảnh tương đối, mốc sai hay ảnh không giải mã được. Thử JPEG nhiều khung và lỗi siêu dữ liệu.


- **SC-013** Kiểm tra chọn thiết bị với cấu hình giả lập và khi không có GPU. Đối chiếu ghép SIFT hai chiều trên OpenCL với kết quả tham chiếu, kiểm tra dữ liệu ít điểm và ảnh trùng. Chạy thử chuyển về CPU khi lỗi, phân biệt cache và không sử dụng lại cơ sở dữ liệu ghi dở. Thử bản Windows đóng gói và ghi riêng kết quả bộ thực thi phần mềm, lớp tương thích và GPU vật lý.

## Xử lý cục bộ trong trình duyệt
- **FR-020** Căn ảnh bằng WebAssembly ngay trong Framework và trang Flycam, không cài ứng dụng, không tải ảnh lên máy chủ, không yêu cầu lưu trước. Hỗ trợ WebGPU, CPU khi thiếu WebGPU, dừng, tiến độ, thử lại và xem camera, điểm màu, tải báo cáo, PLY và mô hình thưa. Không đổi quy trình Windows.
- **FR-021** Cho phép DEM bề mặt và Ortho xem trước trên mô hình đã định vị. Từ chối bản đồ khi thiếu định vị hoặc sai điểm kiểm. Khi đổi ảnh hay tham số phải hủy kết quả trước. Bước tạo DEM dùng kết quả dựng dày theo FR-022 và FR-023.
- **SC-014** Chạy thực mã WASM bằng Chromium với 8 JPEG có mốc, kiểm tra dừng và chạy lại, ít nhất 6 camera và 100 điểm, tải sản phẩm, giữ ảnh tại máy. Kiểm tra dùng lại mô hình, DEM và Ortho, chặn điểm kiểm dịch 5 m. Ghi riêng môi trường chưa thử.

## Dựng dày và xuất bản trên web
- **FR-022** Sau căn ảnh, dùng các cặp camera đã định hướng và ảnh gốc để tính chiều sâu, kiểm tra khớp thuận nghịch, loại điểm kém tin cậy, lưu điểm dày màu PLY. Hỗ trợ dừng, tái sử dụng kết quả trong phiên và báo thiếu dữ liệu. Không thay thế bằng nội suy điểm thưa khi xử lý thất bại.
- **FR-023** Với mô hình định vị đạt kiểm tra, tạo DSM, DTM ước tính và Ortho từ điểm dày. Xuất GeoTIFF có hệ chiếu, kích thước ô, giá trị trống và ảnh PNG. Nêu rõ độ phân giải thực tế, vùng không có dữ liệu và giới hạn DTM. Giữ khả năng xử lý theo bước hoặc tự động.
- **FR-024** Cấu hình S3 trong trình duyệt, xuất bản một nút sau khi có Ortho. Áp dụng FR-012 đến FR-014. Chỉ tiến trình gửi bản đồ mới kết nối đích HTTPS. Không lưu khóa ở trình duyệt, không chuyển khóa qua Framework, không gửi ảnh gốc. Báo rõ yêu cầu CORS, không ghi đè trang bên thứ ba, chỉ cập nhật trang hiện hành sau khi kiểm tra đủ sản phẩm.
- **SC-015** Với 8 ảnh thử có mốc, vượt 1.000 điểm đo dày, đo được nhiều mức cao độ, đọc được PLY, GeoTIFF DSM, DTM, Ortho đúng hệ tọa độ, không chạy lại ghép dày khi chuyển từ DEM sang Ortho. Lỗi mốc 5 m phải chặn bản đồ. Thử cả chế độ tự động với JPEG GPS.
- **SC-016** Từ Chromium xuất bản lên đích HTTPS thử nghiệm khác nguồn, kiểm tra chữ ký, loại và nội dung tệp, độ trong suốt, xem và phóng bản đồ, thử lại, từ chối truy cập, dừng, thay đổi đồng thời. Phân biệt kiểm thử mô phỏng với kho thật.

## Khôi phục xử lý trên web
- **FR-025** Mặc định tự lưu cục bộ khi bắt đầu xử lý Web. Báo rõ dung lượng ảnh, có thể tắt trước khi chạy. Không tạo bản sao khi chọn ảnh. Mở lại cùng trình duyệt và tài khoản cho phép xem tên, mốc, thời gian, dung lượng ước tính, chọn chạy tiếp hoặc mở kết quả và xóa từng bản. Tách trang riêng khỏi tài khoản Framework. Không ghi khóa hay tự phát lệnh gửi S3.
- **FR-026** Lưu các lô đặc trưng, ghép ảnh, mô hình đã căn, từng cặp dựng dày, lưới cao độ, từng lượt chiếu ảnh và sản phẩm đã xong. Tiếp tục đúng chế độ, dùng lại phần đã xác nhận sau đóng trình duyệt hoặc mất điện. Có thể tính lại đơn vị bị ngắt, gồm phép bình sai đang chạy. Cảnh báo khi thiếu dung lượng. Không ghép sai dự án khi thay ảnh, mốc, cấu hình hoặc chạy hai tab.
- **SC-017** Thử Chromium với dữ liệu tổng hợp, dừng hẳn trình duyệt giữa các cặp, khôi phục ở hồ sơ cũ, kiểm tra không chạy lại phần đã lưu, mở sản phẩm sau tải lại, so sánh PLY và GeoTIFF. Kiểm tra tắt tự lưu, xóa, xung đột giữa tab và lỗi lưu. Không dùng ảnh hay khóa khách hàng.

## Tăng tốc dựng dày trên web
- **FR-027** Tự chọn WebGPU khi khả dụng để tìm thị sai hai chiều. Khi chọn CPU, không có GPU hoặc lỗi thiết bị thì dùng WebAssembly SIMD song song theo luồng và bộ nhớ cho phép. Giữ đường JavaScript tương thích. Báo cách tính đã dùng. Dừng phải giải phóng bộ xử lý.
- **FR-028** Giữ thứ tự hợp nhất, màu, tọa độ, lọc thuận nghịch, mốc tự lưu theo cặp và các kiểm tra định vị. Không truyền ảnh qua mạng. Chạy được trên trang không bật bộ nhớ chia sẻ.
- **SC-018** So sánh đầu ra số nguyên với cách tính cũ ở biên ảnh, dải cuối, vùng trống, trường hợp đồng hạng và ghép ngược. Chạy thử nghiệm WebGPU tách riêng với thiết bị phần mềm và đường SIMD, kiểm tra dự phòng, hủy, khôi phục và mã băm sản phẩm. Đo thời gian trên cùng ảnh và ghi rõ thiết bị.

## Chất lượng riêng cho từng công đoạn web
- **FR-029** Chọn ảnh, căn ảnh, dựng điểm dày, tạo DEM, tạo Ortho và xuất là sáu bước riêng trên web. Dừng tại từng sản phẩm để xem, chọn chất lượng bước kế tiếp hoặc chạy tự động theo cấu hình từng bước. Mức Tiết kiệm khi căn không hạ độ phân giải mặc định của các bước sau. Dựng dày và chiếu màu đọc lại ảnh gốc, kể cả khi đổi chất lượng từ bản lưu cũ. Cho chọn cạnh ảnh dựng dày độc lập với căn ảnh, độ phân giải DEM và Ortho riêng, chất lượng WebP lúc xuất.
- **FR-030** Giữ căn ảnh khi thay chất lượng dựng dày. Giữ đám mây khi đổi DEM và giữ cả DEM khi đổi Ortho. Tự lưu đúng lựa chọn và chỉ tái sử dụng phần tương thích. Báo cáo, phép đo, GeoTIFF và S3 dùng lưới của đúng sản phẩm. Không công bố độ chính xác thực địa theo kích thước ô.
- **SC-019** Thử chạy riêng đến điểm dày chưa xuất DEM, thay độ phân giải DEM rồi Ortho và khôi phục sau F5. Đối chiếu mã băm, kích thước và tọa độ. Kiểm tra dự án cũ, thay cạnh ảnh dựng dày, chế độ tự động, từ chối điểm kiểm sai và giữ tùy chọn chất lượng WebP.
