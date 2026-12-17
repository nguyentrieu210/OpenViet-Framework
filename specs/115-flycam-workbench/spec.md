# SPEC 115: Flycam thành bàn làm việc ghép được
- Chủ dự án thấy giao diện Flycam xấu và lệch khỏi OpenViệt. Bản này dựng lại Flycam thành bàn làm việc có thanh trình đơn, thanh công cụ biểu tượng và các khung ghép theo cách làm quen thuộc của phần mềm đo ảnh. Chỉ lấy bố cục và luồng thao tác, không dùng tên, biểu tượng hay tài nguyên của sản phẩm khác.
- Dùng đúng Dockview, kho bố cục, sổ lệnh và lớp giao diện mà GIS trong packages/workbench đang dùng. Không tạo hệ ghép khung thứ hai. Trang /flycam/ chạy riêng và ứng dụng nhúng trong Framework dùng cùng một bàn làm việc.
- Giữ mọi hành vi đã có: tự lưu và chạy tiếp, bản lưu chuyến bay, chất lượng từng bước, WebGPU/WASM, xuất bản S3, Xem trên GIS, xuất GeoJSON và tải bản Windows.
- Không đổi thuật toán, bộ dựng hình hoặc mã tính toán. SPEC 116 thay phần hiển thị 3D, Ortho, DEM; mỗi khung chỉ gọi một thành phần.

FR-1151: Flycam dùng Dockview của Framework. Mỗi khung kéo, ghép thẻ, đóng và đổi cỡ được; mở lại từ trình đơn Xem. Bố cục mặc định: Không gian làm việc và Tham chiếu bên trái cùng nhóm thẻ, tài liệu ở giữa, Ảnh và Báo cáo / Nhật ký ở dưới. Bố cục lưu theo người dùng bằng kho bố cục của workbench và có lệnh Khôi phục bố cục mặc định. Bố cục hỏng hoặc lạ thì dựng lại mặc định.
SC-1151: Chromium mở trang riêng ở 1440×900, kiểm tra vị trí các khung mặc định, đóng Báo cáo / Nhật ký, kéo Tham chiếu sang nhóm Ảnh, nạp lại trang thấy giữ nguyên, mở lại từ Xem rồi khôi phục bằng Ctrl+K.

FR-1152: Thanh trình đơn gồm Tệp, Chỉnh sửa, Xem, Quy trình, Công cụ, Trợ giúp. Quy trình xếp đúng chuỗi Thêm ảnh…, Căn ảnh…, Dựng điểm dày…, Tạo DEM…, Tạo Ortho…, Xuất…; mỗi bước mở hộp thiết lập dùng lại chất lượng từng bước. Mục không dùng được vẫn hiện và ghi lý do. Tải Windows x64 và SHA-256 nằm trong Tệp. Trạng thái bước (xong, đang chạy, bị gián đoạn, lỗi, cần làm trước) hiện ở cây và trong Quy trình.
SC-1152: Kiểm tra bàn phím trên thanh trình đơn, thứ tự bảy mục Quy trình, lý do của mục bị khóa, liên kết tải trong Tệp; luồng cục bộ mở hộp Căn ảnh và đổi chất lượng từng bước như trước.

FR-1153: Mọi lệnh của trình đơn và thanh công cụ đi qua một sổ lệnh. Khi nhúng, lệnh vào sổ của Framework và mở bằng Ctrl+K của Framework; trang riêng có bảng lệnh riêng. Phím tắt Ctrl+O, Ctrl+Shift+O, Ctrl+S, PageUp, PageDown gọi đúng lệnh đó và không chạy khi đang gõ hoặc có hộp thoại. Thanh công cụ biểu tượng gồm tệp, quy trình, công cụ và chế độ xem, cạnh đó là tiến độ với nút Dừng. Bỏ bảng bước lớn và các dải thông tin.
SC-1153: Ctrl+O mở chọn ảnh, Ctrl+K chạy Khôi phục bố cục mặc định; luồng nhúng vẫn Xuất GeoJSON, Xem trên GIS và mở Tệp ứng dụng qua trình đơn Tệp.

FR-1154: Khung Không gian làm việc là cây: dự án, Ảnh (n), Mốc đo, Căn ảnh, Đám mây điểm, Mô hình độ cao (DEM), Bình đồ (Ortho). Mỗi nút có trạng thái, mở bằng nhấp hoặc Enter và có trình đơn ngữ cảnh mở bằng chuột phải, phím ContextMenu hoặc Shift+F10.
SC-1154: Cây hiện Ảnh (3), mũi tên chuyển nút, Shift+F10 mở trình đơn ngữ cảnh và Escape trả tiêu điểm về nút.

FR-1155: Khung Tham chiếu có bảng ảnh với kinh độ, vĩ độ, độ cao, trạng thái và đã căn; dòng tổng. Bảng mốc có ô chọn khống chế hay kiểm tra, tọa độ, số ảnh đã đánh dấu và sai số sau căn; dòng RMSE. Chọn một dòng ảnh mở ảnh đó. Biểu mẫu mốc đo đặt ngay dưới bảng.
SC-1155: Bảng ảnh có ba dòng, dòng tổng ghi 3 ảnh · 2 có GPS, chọn copy.jpg thì tài liệu ảnh mở đúng ảnh.

FR-1156: Khung Ảnh thay dải ảnh cũ: lưới hoặc danh sách ảnh thu nhỏ, bộ lọc, dấu đã căn hoặc chưa căn, mũi tên chuyển ảnh.
SC-1156: Khung Ảnh có ba mục, đổi Lưới và Danh sách được; bộ lọc Bản trùng, Lỗi và Thiếu GPS chạy như trước.

FR-1157: Tài liệu ở giữa là các thẻ Dockview: Ảnh chụp (xem ảnh, chuyển ảnh, đặt mốc), Mô hình 3D, Bình đồ, Bề mặt. Mỗi thẻ sản phẩm chỉ gọi một thành phần ModelView, OrthoView hoặc DemView; công cụ đo nằm trên thanh công cụ của khung xem. Thẻ sản phẩm chỉ có khi có sản phẩm. Kết quả bị từ chối mở Báo cáo / Nhật ký. Báo cáo xử lý và tệp xuất nằm ở Báo cáo / Nhật ký và Xuất sản phẩm.
SC-1157: Luồng WASM chạy đủ căn ảnh, dừng và chạy lại, điểm dày, DEM, Ortho, xuất tệp, chạy tiếp sau khi tắt trình duyệt, xuất bản S3, từ chối mốc kiểm và đổi từng bước bằng trình đơn mới.

FR-1158: flycam.css chỉ dùng biến giao diện chung, không có mã màu riêng. Theo sáng, tối và bảng màu của Framework ở cả hai chế độ. Nền khung xem giống nền bản đồ GIS. Khi nhúng không có thanh tiêu đề thứ hai; trang riêng có thanh ứng dụng gọn giống Framework với nút đổi sáng tối.
SC-1158: Kiểm tra tĩnh không thấy mã màu trong flycam.css; kiểm tra kiểu TypeScript của web và workbench đạt.

FR-1159: Chữ đạt tương phản AA ở sáng và tối, tiêu điểm luôn thấy, thứ tự Tab hợp lý, vai trò ARIA đúng cho trình đơn, thanh công cụ, cây, bảng và hộp thoại. Hộp thiết lập dùng dialog gốc dạng modal, Escape đóng và trả tiêu điểm. Tôn trọng prefers-reduced-motion.
SC-1159: Đo tương phản của thanh trình đơn, cây, thẻ, chữ trống và thanh ứng dụng ở sáng và tối đều từ 4.5:1; Escape đóng hộp Căn ảnh và trả tiêu điểm về nút trên thanh công cụ.
