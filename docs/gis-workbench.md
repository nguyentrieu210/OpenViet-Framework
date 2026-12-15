# GIS Workbench trong OpenViet Framework

Cổng OpenViet, ERP và GIS dùng chung `WorkbenchFrame` của Framework. Khung này chứa thanh trên, điều hướng, bảng lệnh, cài đặt giao diện và thanh trạng thái. GIS cung cấp bộ chọn tổ chức, dự án và công cụ tạo lớp trong vùng làm việc. Mở tài khoản ở góc trên bên phải để đăng xuất.

Framework tạo một Dockview cho không gian GIS. **Trình duyệt** nằm trên cùng bên trái. Bên dưới là **Lớp dữ liệu**, luôn nhìn thấy khi duyệt nguồn. **Số hóa nâng cao** mở khi vẽ hoặc đo, tự ẩn khi kết thúc. Muốn giữ khung, mở thủ công từ **Xem**. Kéo tiêu đề để tách hoặc ghép các khung. Khi chuyển từ bố cục mặc định cũ, lần đầu mở dự án sẽ tách hai tab Trình duyệt và Lớp. Các bố cục đã đặt tên vẫn giữ cấu hình riêng. **Thuộc tính** mở bên phải khi chọn đối tượng. **Bảng dữ liệu** mở dưới bản đồ. Có thể kéo tab để đổi vị trí và kéo đường phân cách để chỉnh kích thước. Bố cục mới được lưu riêng theo tài khoản, tổ chức và dự án. Dùng **Thiết lập → Khôi phục bố cục QGIS** để về mặc định.

## GIS tích hợp trong Framework

Ở tổ chức được khai báo bằng meta `openviet-gis` và không có dịch vụ GIS độc lập, mở `/app?app=openviet_gis` để chọn dự án hoặc tạo dự án đầu tiên. Framework dùng một thanh điều hướng và một Dockview. Người dùng không cần mở tệp, đăng nhập thêm hoặc đổi tên miền. Lần đầu, chủ tổ chức đã xác minh bấm **Kích hoạt GIS**. Khi truy cập bị từ chối, giao diện dừng tại thông báo quyền. Tệp Flycam không tự tải lên.

API `/gis/api/v1/` cùng nguồn đi qua dịch vụ phiên riêng trên máy chủ. Dịch vụ kiểm tra phiên tổ chức Framework mỗi yêu cầu, giới hạn tổ chức bằng cấu hình máy chủ và dùng danh tính OpenViệt ID đã xác minh để lấy phiên GIS nội bộ. Quyền thành viên và quyền dự án GIS vẫn được kiểm tra riêng. Mã phiên GIS và khóa kích hoạt ở phía máy chủ. Tạo lớp và cập nhật đối tượng ghi vào PostgreSQL/PostGIS. Nút **Lưu bản đồ** trên thanh công cụ ghi cấu hình bản đồ. Chọn **Dự án → Cấu hình dự án** để lưu góc nhìn hoặc xem lại phiên bản. Trình duyệt nhớ tối đa 20 mã dự án gần đây trong phiên theo tài khoản và tổ chức.

### Màn hình dự án

Mở GIS lần đầu để xem các dự án được cấp quyền. Dự án đã mở trong phiên được đưa lên đầu. **Dự án trống** mở hộp tạo dự án. Khi tải lại, GIS mở lại dự án đang chọn nếu vẫn có quyền. Nút **Mở dự án** đưa về danh sách. Dùng **Xem** để mở lại một khung đã đóng.

### So sánh và xem theo thời gian

- **Xem → Bản đồ so sánh** mở khung bên phải với các đối tượng đã tải và đang hiển thị. Mở **Thứ tự lớp** để đổi thứ tự hoặc ẩn lớp riêng trong khung đó. Khi bản đồ chính đang lọc hoặc mới tải một phần lớp, khung này chỉ so sánh phần đang thấy.
- **Xem → Bản đồ theo thời gian** đọc toàn bộ một lớp có trường **Thời điểm**, kể cả khi lớp đang ẩn trên bản đồ chính. Dữ liệu phải đủ số lượng và đúng phiên bản. Nhập giá trị có múi giờ, chẳng hạn `2026-12-15T01:00:00+07:00`. Giá trị này thuộc ngày 14/12 theo UTC. Dùng thanh trượt hoặc **Phát** để duyệt những ngày có dữ liệu.
- **Khoảng tùy chọn** nhận thời điểm bắt đầu và kết thúc kèm múi giờ, bước theo phút, trường kết thúc tùy chọn. Mỗi khung tính cả đầu và loại trừ cuối. Sự kiện kéo dài xuất hiện ở mọi khung có giao nhau. Các dòng thiếu thời điểm hợp lệ được đếm riêng. Giới hạn 5.000 khung, mỗi bước từ 1 phút đến 366 ngày.
- Cả hai khung chỉ đọc vector, dùng nền tổng quan nội bộ. Chọn **Lấy góc nhìn chính** để căn một lần hoặc **Theo bản đồ chính** để theo tâm, tỷ lệ, xoay và nghiêng khi bản đồ chính đổi góc nhìn. Tùy chọn trên trình duyệt tách theo tài khoản, tổ chức, dự án và công cụ. Chỉ lưu mã lớp, thứ tự, trạng thái ẩn, đồng bộ và góc nhìn. Giới hạn 100 lớp, 5.000 đối tượng và 200.000 đỉnh cho một khung.

### Bố cục làm việc trên desktop

- Kéo tay nắm từng cụm công cụ giữa hai hàng hoặc dùng phím mũi tên khi tay nắm có focus. Giữ **Space** khi chuột trên bản đồ để di chuyển tạm thời.
- Bấm **EPSG** để tìm trong 24 hệ hiển thị theo mã, tên, kinh tuyến hoặc địa danh tham khảo. Đối chiếu mã với hồ sơ dự án. Số đọc theo mét là Đông, Bắc. Với WGS 84 bấm **0.0°** để chuyển DMS, nhập kinh độ và vĩ độ thập phân rồi Enter để đổi tâm. Đổi hệ hiển thị không chuyển dữ liệu. Việc chuyển tọa độ số để đọc khác với độ chính xác trắc địa.
- Nhấn **F7** để ẩn các khung phụ, **F8** để ẩn thêm hai thanh công cụ GIS. Nhấn lại hoặc bấm **Hiện lại bố cục**. Chế độ này tạm thời, không thay bản lưu khi tải lại trang. Hai phím này thay cho tổ hợp Ctrl+Tab và Ctrl+Shift+Tab của [QGIS](https://docs.qgis.org/3.44/en/docs/user_manual/introduction/qgis_gui.html) để trình duyệt vẫn chuyển tab bình thường.
- Chọn **Thiết lập → Bố cục làm việc** hoặc nhấn chuột phải trên thanh công cụ. Bật từng thanh và chọn cỡ biểu tượng. Đặt tên rồi bấm **Lưu bố cục**. Bấm vào tên đã lưu để mở. Cập nhật, đổi tên, xuất và xóa dùng các nút trên cùng dòng. Hoàn tất chỉnh sửa trước khi chuyển bố cục.
- Tối đa 32 bố cục trong trình duyệt cho mỗi tài khoản, tổ chức và dự án. Có thể chuyển máy bằng **Xuất bố cục hiện tại** và **Nhập bố cục**. Tệp JSON tối đa 128.000 byte, chỉ chứa thông tin khung, tab, vị trí cửa sổ nổi và tùy chọn thanh công cụ. Khi nhập, chỉ các khung GIS đã đăng ký mới được dựng lại. Bấm vào tên vừa nhập để áp dụng.
- Hỗ trợ các khung tương ứng của tệp bố cục cũ gồm bản đồ, lớp, thông tin, bảng thuộc tính, so sánh và thời gian. Bố cục có plugin lạ, cửa sổ trình duyệt tách biệt hoặc thiếu bản đồ chính sẽ bị từ chối. Bản lưu cá nhân trên máy chủ GIS cũ chưa hỗ trợ đủ các khung mới.

### Bản đồ dự án

- Chuyển **2D / Địa cầu** ở góc phải dưới bản đồ. Vào **Trợ giúp → Mã nguồn GIS (AGPL)** để tải mã nguồn dịch vụ.
- Nút hai ô vuông trên tiêu đề khung trái tách khung ra khỏi nhóm. Bấm nút gắn lại để đưa về vị trí mặc định. Đóng khung thuộc tính sẽ trả khoảng trống cho bản đồ và giữ chiều rộng cột trái.

- Khi vẽ hoặc đo, dùng **Số hóa nâng cao** để nhập kinh độ X và vĩ độ Y theo EPSG:4326. Sau đỉnh đầu tiên, chọn **d / α** để nhập khoảng cách theo mét và phương vị tính theo chiều kim đồng hồ từ hướng Bắc. Khoảng cách được tính gần đúng trên mặt cầu.
- Nhấn **X**, **Y**, **D** hoặc **A** khi bản đồ có tiêu điểm. Nhập giá trị rồi nhấn **Enter** hoặc bấm ổ khóa. Bấm trên bản đồ để đặt đỉnh tại vòng tròn xem trước. **Giữ** áp dụng khóa cho các đỉnh tiếp theo. **Esc** xóa khóa. Để đặt một đỉnh bằng cả hai giá trị đã nhập, bấm dấu kiểm. **Ctrl+Z** và **Ctrl+Y** hoàn tác và làm lại trong bản vẽ hiện tại.
- Sau đỉnh đầu tiên, chọn **Hướng đoạn vẽ** hoặc nhấn **P** để chuyển giữa song song, vuông góc và tự do. Hướng mặc định lấy từ đoạn vừa vẽ. Bấm **Chọn cạnh chuẩn** rồi bấm gần giữa một cạnh có sẵn để dùng cạnh đó. Quan hệ song song và vuông góc tính trong mặt phẳng EPSG:3857. Bước góc làm tròn phương vị. Nhập phương vị riêng sẽ bỏ quan hệ hướng.
- Nhấn **S** để bật bắt dính. Trong **Thiết lập → Thiết lập bắt dính**, chọn đỉnh, cạnh hoặc ưu tiên đỉnh. Chọn tất cả lớp đang hiện, lớp hiện tại hoặc từng lớp cụ thể. Ngưỡng có thể dùng pixel màn hình (4–25) hoặc mét chiếu EPSG:3857 (0,1–1.000). Bỏ trống ngưỡng từng lớp để dùng ngưỡng chung. Trình duyệt nhớ cấu hình riêng theo tài khoản, tổ chức và dự án. Chỉ dữ liệu đã tải và đang hiện mới tham gia. Khi có khóa, điểm bắt dính là đầu vào trước khi áp dụng khóa.

- Mở **Lớp dữ liệu** để tổ chức dữ liệu. Nếu dự án trống, bấm **Tạo lớp đầu tiên**. **Trình duyệt** đọc các nguồn PostGIS của dự án theo quyền, mỗi lần tối đa 100 nguồn. Mở tên nguồn để xem trường, hệ tọa độ và các lớp đã liên kết. **Chú giải** hiển thị ký hiệu từng lớp đang bật.
- Giữ chuột phải, kéo ngang để xoay, kéo lên để nghiêng và kéo xuống để hạ góc. Dùng Shift + ↑ hoặc ↓ để chỉnh từng 5°. Nút **3D** dưới la bàn chuyển nhanh giữa góc phẳng và 45°. Góc tối đa là 60°. Phép chiếu phối cảnh trên mặt phẳng Mercator giữ nguyên các lớp, không dựng địa hình cao độ. Để lưu góc nhìn cho dự án, chọn **Tùy chọn bản đồ**, **Lấy góc nhìn** và **Lưu**.

- Trong **Lớp dữ liệu**, kéo tên lớp lên hoặc xuống để đổi thứ tự vẽ. Dùng Alt và phím mũi tên lên hoặc xuống khi tên lớp có tiêu điểm. Việc gộp nhóm giữ nguyên thứ tự vẽ trên bản đồ. Khi các thành viên của một nhóm nằm xen kẽ với nhóm khác, cây hiển thị chúng cùng nhau tại vị trí thành viên đầu tiên. Tìm theo tên, nhóm, kiểu hình học hoặc lọc theo trạng thái hiển thị và quyền sửa. Thanh công cụ cho phép tạo lớp, đặt nhóm, ẩn hiện và thu gọn cây. Bấm chuột phải vào lớp để phóng tới phần đã tải, mở bảng thuộc tính hoặc chỉnh ký hiệu.
- Nhấp đúp tên lớp hoặc nhấn **Alt+Enter** để mở **Thuộc tính lớp** gồm thông tin, nguồn, ký hiệu, nhãn, trường, bộ lọc và hiển thị theo mức zoom. **Áp dụng** giữ cửa sổ mở, **Hủy** bỏ phần chưa áp dụng. Bộ lọc chỉ tác động đến phần đã tải. Bấm bánh răng mở **Kiểu lớp** bên phải. Đặt tên nhóm như `Khảo sát/Đợt 1` rồi bấm **Áp dụng**. Hỗ trợ bốn cấp. Xóa tên rồi áp dụng để đưa lớp ra ngoài nhóm. Ô chọn cạnh nhóm bật hoặc tắt tất cả các lớp có thể đọc thuộc nhóm, kể cả nhóm con.
- Giữ **Ctrl** khi bấm để chọn thêm hoặc bỏ chọn từng lớp. Giữ **Shift** để chọn một dải lớp đang thấy. Trong cây, **Ctrl+A** chọn tất cả các lớp đang hiện trong danh sách, bỏ qua lớp bị lọc, nằm trong nhánh đã thu gọn hoặc không có quyền đọc. Chọn nhiều lớp rồi kéo để đổi thứ tự vẽ theo lô, hoặc kéo vào tiêu đề nhóm để chuyển các lớp sang nhóm đó.
- Bấm chuột phải hoặc **Shift+F10** trên lớp hay nhóm. Dùng phím mũi tên, Home, End và Enter để chạy lệnh, Esc để quay lại. **Chỉ hiện** giữ các lớp đã chọn và ẩn phần còn lại. Dùng **Khôi phục hiển thị** trước khi lưu để quay lại trạng thái ban đầu. Trạng thái ẩn hiện hiện tại sẽ được ghi cùng bản đồ khi bấm lưu.
- Bấm **F2** trên nhóm để đổi tên hoặc chuyển nhánh. **Giải tán nhóm** đưa lớp và nhóm con lên một cấp. **Đưa ra khỏi nhóm** đưa lớp ra ngoài mọi nhóm. Các lệnh này thay đổi cấu hình bản đồ, dữ liệu đối tượng vẫn được giữ nguyên. Bấm **Lưu bản đồ** sau khi kiểm tra.
- Khi chọn nhiều lớp, đổi ký hiệu và bật tắt nhãn theo lô. Sao chép kiểu nhãn giữ nguyên trường đích. Nhãn có ưu tiên, tránh va chạm và tùy chọn chỉ hiện tập chọn.
- Chọn một trường làm nhãn, chỉnh độ đậm, bán kính điểm hoặc độ rộng nét. Phần **Nguồn dữ liệu** cho biết hệ tọa độ, số đối tượng đã tải, mã lớp và phiên bản. Chọn **Lưu bản đồ** để ghi thay đổi hiển thị. Lịch sử bản đồ lưu cả nhóm và kiểu hiển thị.
- Chọn **Địa cầu** để xem các đối tượng đã tải trên cầu. Số hóa diễn ra trên mặt phẳng 2D. Khởi động thao tác sửa từ địa cầu sẽ đưa bản đồ về 2D.
- Trong GIS dự án tích hợp, nền mặc định là **Google Satellite**, không kèm địa danh. Trình duyệt gửi chỉ số ô ảnh tương ứng với góc nhìn tới nguồn Google cũ không chính thức. Hình học và thuộc tính của dự án không được gửi cùng yêu cầu ảnh. Đổi nguồn ở bên phải thanh công cụ. Lựa chọn này được lưu trong trình duyệt theo tài khoản và tổ chức. Khi zoom, GIS giữ mức đã tải trong lúc ảnh mới về. Ô lỗi được thử lại và lấy phần tương ứng từ ảnh cấp cha. Toàn vùng thất bại thì chuyển tạm về nền tổng quan và cho phép thử lại. Nền tổng quan chỉ hiển thị ở tỷ lệ nhỏ. Chế độ tệp vẫn yêu cầu chọn nền ngoài thủ công.
- **Lọc cây lớp** mở ô tìm khi cần. Nhấn số bên cạnh tên lớp để mở danh sách đối tượng. **F6** mở bảng thuộc tính bên dưới. **Ctrl+S** lưu cấu hình bản đồ đã thay đổi khi có quyền. Thao tác ghi đối tượng vẫn cần xác nhận riêng.
- **Phóng theo khung** cho phép kéo một vùng hoặc bấm một điểm. Hai nút mũi tên chuyển giữa các góc nhìn gần đây. Khung nhìn tự căn lại sau khi thêm hoặc thay đổi hình học. Chọn **Xem** để mở lại những khung đã đóng.

### Tính trường trên máy chủ

Chọn vùng trên bản đồ hoặc đánh dấu dòng trong bảng thuộc tính, sau đó bấm **Tính trường**. Phạm vi đã chọn chỉ gồm đối tượng của lớp hiện tại. Phạm vi đã tải lấy các dòng khớp bộ lọc trong bảng. Chỉ lựa chọn **Toàn lớp trên máy chủ** mới bỏ qua bộ lọc và bao gồm dữ liệu chưa tải.

Chọn trường đích, nhập biểu thức như `round($area, 2)` hoặc `upper("name")` rồi bấm **Xem trước**. Trên EPSG:4326, diện tích tính bằng m² và chiều dài bằng mét. Máy chủ giới hạn 20.000 đối tượng, trả tối đa 50 dòng mẫu và 50 lỗi. Biểu thức phụ thuộc thời gian như `now()` được tính lại lúc ghi. Thay đổi trường, biểu thức hoặc phạm vi yêu cầu xem trước lại. Khi xác nhận, máy chủ ghi trong một giao dịch. Lịch sử tách từng phần tối đa 2.000 dòng, nên hoàn tác lần mới nhất chỉ đảo phần cuối nếu thay đổi lớn hơn 2.000 dòng. Người dùng bị giới hạn theo vùng hoặc đối tượng có thể bị từ chối tính trường trên máy chủ.

### Lịch sử dữ liệu PostGIS

Chọn một lớp rồi nhấn **Lịch sử** trong bảng lớp. Cửa sổ hiển thị tối đa 200 lần chỉnh sửa gần nhất của nguồn. Chọn một lần để xem người thao tác, thời điểm, giá trị trước và sau. Mở **Hình học** để so sánh tọa độ theo hệ gốc của lớp. Lịch sử cấu hình bản đồ được quản lý riêng.

Nếu có quyền sửa và phiên bản lớp còn khớp, chọn lần mới nhất rồi bấm **Hoàn tác** hoặc **Làm lại**. Xem số thao tác trước khi xác nhận. Máy chủ ghi một thay đổi mới cho cả dự án và giữ lại lịch sử cũ. Nếu kết nối bị ngắt khi ghi, chọn **Kiểm tra kết quả**. Chỉ dùng **Gửi lại cùng mã** khi cần gửi lại yêu cầu cũ. Nếu có người khác vừa sửa lớp, bấm **Tải lại lớp** để xem dữ liệu mới nhất.

## Cấu hình dịch vụ độc lập

Khi triển khai dịch vụ độc lập, ERP và GIS có bản dựng web và phiên API riêng. Máy chủ OpenVietGIS quản lý phiên OpenViet ID, tổ chức, quyền dự án, CSRF, lớp và dữ liệu không gian. Người dùng vào `/app`, chọn tổ chức và dự án. Liên kết chi phí khảo sát từ ERP có dạng `/app/organizations/{organization_id}/projects/{project_id}/map`. Nếu không có quyền hoặc mã dự án sai, màn hình báo lỗi và không tự mở bản đồ khác.

## Chọn nguồn dữ liệu

Khi tổ chức đã bật dịch vụ GIS và Framework có công cụ tệp, thanh trên hiển thị **Dự án** và **Tệp**. Chuyển qua lại giữ nguyên hai vùng làm việc trong phiên. Tệp điểm chụp từ Flycam mở trong **Tệp**. Muốn giữ một bản sao cá nhân, nhấn Ctrl+S rồi lưu tệp .ovgis lên Cloud. Không có thao tác tự nhập dữ liệu vào dự án của tổ chức.

## Chọn và xử lý dữ liệu tệp

- **Chọn hình chữ nhật** quét lớp hiện tại. Với **Chọn đa giác**, bấm các đỉnh rồi nhấn Enter hoặc bấm lại đỉnh đầu. Backspace bỏ đỉnh cuối. Esc thoát. Shift thêm vào tập chọn, Alt loại ra. Có thể đổi cách chọn bằng thanh nhỏ ngay trên bản đồ.
- **Nhận diện tất cả lớp** tìm đối tượng ở cùng vị trí trong các lớp đang hiện. Dùng danh sách trong **Chi tiết** để chuyển đối tượng. Bấm **Giữ riêng lớp này** trước khi xuất GeoJSON hoặc xóa nếu có nhiều lớp trong tập chọn. Thao tác xóa cần xác nhận và hỗ trợ hoàn tác.
- F6 mở bảng thuộc tính. Đánh dấu từng dòng hoặc toàn bộ kết quả lọc, kể cả dòng ở trang sau. Dùng nút lọc tập chọn để xem và xuất CSV.
- Trong bảng một lớp đang hiện, **ƒx** dùng các dòng được chọn trong kết quả đang lọc. Khi không chọn đối tượng nào, phạm vi là toàn bộ kết quả. Kiểm tra số dòng trong hộp trước khi áp dụng. Một lỗi ở bất kỳ dòng nào sẽ chặn cả lô.
- Nhập tên trường đích và công thức như `[Diện tích] / 10000`. Dùng dấu chấm thập phân, ngoặc và bốn phép tính cơ bản. Kết quả làm tròn một lần, nửa đơn vị làm tròn ra xa số 0. Chọn **Thập phân dạng chữ** để giữ đến 18 chữ số sau dấu thập phân. Xem trước tối đa 100 dòng thay đổi. Ctrl+Z hoàn tác cả lần ghi.
- **Thống kê nhóm** đếm dòng theo trường hoặc tính tổng, trung bình, nhỏ nhất và lớn nhất. Giá trị null, chuỗi rỗng và trường thiếu được đếm riêng khỏi các số hợp lệ. CSV chứa đủ nhóm, kể cả nhóm ngoài phần xem trước.

Những thao tác này thay đổi lớp tệp trong phiên. Để giữ kết quả, tải GeoJSON hoặc lưu dự án Cloud.

## Làm việc trên bản đồ

1. Chọn **Dự án mới** nếu tài khoản được phép. Tạo **Lớp mới** với hình học điểm, đường hoặc vùng. Đặt tên và khai báo thuộc tính. Máy chủ quyết định quyền ghi.
2. Chọn lớp để bật hiển thị, đổi màu, chọn một đối tượng hoặc di chuyển đến vị trí của nó. Dùng **Vừa bản đồ** để xem toàn bộ phần dữ liệu đã tải. Bấm Ctrl+K để tìm lệnh hoặc mở lại bảng đã đóng.
3. Trong **Thuộc tính**, thêm đối tượng bằng chuột hoặc nhập tọa độ WGS 84. Áp dụng hình học rồi điền thuộc tính và lưu. Chỉ có thể sửa hình học đơn được hỗ trợ trên nguồn EPSG:4326. Xóa cần xác nhận. Khi người khác đã cập nhật dữ liệu, đối chiếu thay đổi trước khi xác nhận bỏ bản nháp để tải lại.
4. **Bảng dữ liệu** sắp xếp và tìm trong phần đã tải. Mỗi lượt đọc tối đa 500 đối tượng mỗi lớp. Dùng **Tải thêm đối tượng** để mở rộng kết quả. Ban đầu bật tối đa bốn lớp đọc được. Không dùng số hiển thị để suy ra tổng toàn dự án.

5. Trong **Bản đồ**, sắp xếp lớp và chọn **Lấy góc nhìn** nếu muốn đặt vị trí mở mặc định. Nhấn **Lưu** để ghi một phiên bản cấu hình. Lệnh này giữ riêng dữ liệu đối tượng. Dùng **Lịch sử bản đồ** và **Áp dụng** để xem trước cấu hình cũ, sau đó lưu thành phiên bản mới.
6. Nếu có người lưu trước, bản nháp được giữ để đối chiếu. **Tải lại cấu hình** sẽ yêu cầu xác nhận bỏ thay đổi. Nếu mất kết nối khi lưu, dùng **Kiểm tra lần lưu** trước. **Gửi lại yêu cầu cũ** giữ nguyên mã thao tác và phiên bản ban đầu.

Đây là giao diện vector. Chưa bao gồm nền ảnh trực giao, biên tập topo nâng cao, quản lý quyền tổ chức, quy trình đồng ý của bên thứ ba hoặc bộ công cụ QGIS. Không gửi tọa độ đến dịch vụ bản đồ bên ngoài.

## Dựng và kiểm tra

Từ thư mục gốc, dùng Node 24 và Corepack. Đặt `OVF_API_PROXY` trỏ đến máy chủ GIS QA khi chạy `corepack pnpm dev:gis`. Cấu hình origin chuyển hướng đăng nhập trên GIS và OpenViet ID khớp với trang web. Bản phát hành luôn gọi `/api/v1` cùng origin.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm build:gis
node --test packages/workbench/tests/gis-*.test.mjs
# Cần @playwright/test và Chromium trong môi trường kiểm thử
node e2e/gis-workbench.mjs
```

Bộ Chromium trên dùng API tổng hợp. Kiểm tra riêng với PostGIS trước khi đưa vào sử dụng. Đầu ra là `apps/web/dist-gis`. Việc chọn ứng dụng diễn ra khi dựng.

## Gói App Manager

Dùng proxy của chính phiên bản OpenVietGIS tương thích, đã đối chiếu cấu hình tại `42d8cb201271a98587d03a38dd2e67d5a0589c30`. Truyền tham chiếu ảnh proxy kèm digest cho biến GIS_PROXY_IMAGE.

```sh
docker build -f deploy/service-apps/Dockerfile.gis --build-arg GIS_PROXY_IMAGE="$GIS_PROXY_IMAGE" -t openviet-gis-workbench:qa .
```

Trình dựng giữ nguyên các tuyến API, WebSocket, quy tắc che log và giới hạn truy cập metrics. Nó dừng nếu không nhận diện được cấu hình dự kiến. Dùng digest ảnh kết quả cho web của `openviet_gis` với `webRole=workbench`. Giữ nguyên ảnh proxy và `webRole=api-proxy` của `openviet_gis_server`. Trước khi phát hành, thử tải lại liên kết sâu, đăng nhập và đăng xuất qua OpenViet ID, kiểm tra quyền đọc và ghi bằng hai tài khoản QA, kiểm tra health của web và API.

## Bản đồ và phân tích không gian

Bản đồ 2D ưu tiên MapLibre GL JS 6.18.0. Gói dựng chứa worker cùng origin và giấy phép trong `licenses/maplibre-gl.txt`. Worker chỉ nhận hình học và chỉ số cục bộ. Lớp nền, lưới, nhãn, công cụ chỉnh đỉnh và vùng chọn dùng chung góc nhìn với MapLibre. Khi mất WebGL, máy khách chuyển sang SVG và giữ dữ liệu trong phiên.

Trong **Dự án**, chọn **Công cụ PostGIS**. Gõ tên thuật toán bằng tiếng Việt hoặc tiếng Anh, chọn lớp nguồn, nhập tham số và tên lớp kết quả. Lớp thứ hai cần cùng hệ tọa độ và loại hình học phù hợp. Chọn **Chạy và tạo lớp**, rồi **Xem lớp**. Máy chủ xử lý toàn lớp đã lưu, kể cả dữ liệu chưa tải xuống. Bộ lọc và vùng chọn trên màn hình chỉ áp dụng cho phần đã tải. Vùng đệm dùng mét. Với tham số theo đơn vị lớp, kiểm tra EPSG trước khi chạy.

**Lịch sử** hiển thị tối đa 50 tác vụ gần nhất. Nếu mất phản hồi, mở lịch sử rồi chọn **Làm mới** trước khi gửi lại. Đóng cửa sổ không hủy tác vụ máy chủ. Người được quyền chỉnh sửa có thể yêu cầu hủy tác vụ đang chạy hoặc chạy lại tác vụ lỗi. Nếu dữ liệu nguồn đã đổi, tải lại lớp và tạo yêu cầu mới. Trong **Tệp**, các công cụ cục bộ không tự gửi dữ liệu cho dịch vụ dự án.
