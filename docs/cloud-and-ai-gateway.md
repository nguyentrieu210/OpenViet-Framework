# Tệp cá nhân và cổng AI

## Cloud

Trong Tệp của tôi, chuyển giữa danh sách và lưới bằng nút bên cạnh bộ lọc. Ô tìm kiếm quét toàn bộ kho cá nhân. Đường dẫn cho biết nơi tải tệp lên hoặc tạo thư mục. Kéo tệp từ máy vào một thư mục để tải trực tiếp. Kéo các mục đang chọn lên thư mục hoặc đường dẫn phía trên để chọn đích di chuyển rồi xác nhận. Có thể dùng menu chuột phải hoặc nút ba chấm.

Di chuyển, đưa vào thùng rác, khôi phục và xóa vĩnh viễn nhiều mục được xử lý lần lượt theo phiên bản từng mục. Nếu có lỗi, kiểm tra danh sách đã cập nhật và các mục bị từ chối. Khi tải lên bị gián đoạn, dùng nút thử lại trong phiên để giữ mã của lần tải ban đầu. Nếu danh sách chưa đồng bộ, làm mới trước khi tải tiếp.

Tệp tổ chức hiển thị các tệp mở cho cả tổ chức. Được chia sẻ chỉ hiện tệp người khác cấp riêng cho bạn. Quản trị viên có thể tìm người nhận trong danh bạ theo tên hoặc email. Tài khoản không có quyền xem danh bạ dùng mã thành viên. Bản xem nhanh PDF chạy trong trình duyệt. DOCX và XLSX chỉ hiển thị phần văn bản trích xuất.

Tệp của tôi lưu trực tiếp theo tổ chức và chủ sở hữu. Với kho đối tượng, giới hạn là 1 GiB mỗi tệp, 2 GiB mỗi thành viên trong tổ chức và 8 GiB mỗi tổ chức. Khi chỉ dùng PostgreSQL, các mức tương ứng là 5 MiB, 250 MiB và 2 GiB. Cả hai chế độ giới hạn 500 mục mỗi thành viên và 5.000 mục mỗi tổ chức. Thùng rác vẫn chiếm dung lượng. Chỉ xóa thư mục trống. Khôi phục về thư mục gốc riêng tư.

Kho đối tượng nhận các phần 4 MiB theo thứ tự. Một phiên giữ trước dung lượng trong 24 giờ kể từ phần cuối cùng. Tạm dừng có hiệu lực sau phần đang gửi. Sau khi tải lại trang, chọn đúng tệp trong cùng thư mục và tài khoản trên cùng trình duyệt để tiếp tục. Cần cho phép bộ nhớ cục bộ để giữ mã phiên qua lần tải lại trang. Máy chủ kiểm tra mã băm SHA-256 của mỗi phần và chỉ công bố tệp khi đủ dữ liệu. Tệp trên 32 MiB cần tải xuống để mở.

Chủ tệp có thể cấp quyền đọc cho cả tổ chức hoặc cho tối đa 32 thành viên bằng mã lấy ở Được chia sẻ. Thành viên được chia sẻ có thể tải xuống. Thu hồi không thể xóa bản đã tải về. Thư mục là riêng tư. Tệp ứng dụng dùng quyền của phiếu như trước.

### Vận hành kho đối tượng

Sau migration 0034, cấu hình một bucket riêng cho từng môi trường bằng `OVF_DRIVE_S3_ENDPOINT` (origin HTTPS hoặc `http://drive-store:3900` trên mạng nội bộ riêng), `OVF_DRIVE_S3_REGION`, `OVF_DRIVE_S3_BUCKET`, `OVF_DRIVE_S3_ACCESS_KEY` và `OVF_DRIVE_S3_SECRET_KEY`. Chỉ cấp quyền đọc, ghi và xóa trong bucket này. Không dùng chung bucket với tệp ứng dụng. Các phiên cũ có thể tiếp tục đọc tệp 0033.

Sao lưu đầy đủ PostgreSQL trước khi bật `OVF_DRIVE_MIGRATE=1`. Tiến trình nền đọc lại và kiểm tra từng khối đã sao chép trước khi chuyển bản ghi sang kho đối tượng. Tác vụ dọn dẹp chạy theo tổ chức mỗi phút, gồm phiên bỏ dở quá 24 giờ và tệp đã xóa vĩnh viễn. Sau khi chuyển, cần sao lưu đồng bộ cả PostgreSQL, cấu hình và dữ liệu kho đối tượng. Tạm dừng các thao tác ghi và dọn dẹp trong khi chụp bản sao nhất quán. Khi khôi phục, dùng đúng bucket tương ứng và phiên bản API hỗ trợ 0034. Không tắt kho đối tượng khi còn tệp ngoài PostgreSQL. Bản xuất tài liệu nghiệp vụ không chứa tệp cá nhân, hạn mức AI hay khóa.

## Trò chuyện

Mở AI và nhập trực tiếp vào ô chung. “Mở Cloud”, “Tìm tệp dự toán”, “Tìm việc khảo sát”, “Tóm tắt việc” và “Có bao nhiêu thông báo chưa đọc?” dùng lệnh và quyền của phiên hiện tại. Trợ lý xử lý các thao tác này trên thiết bị, chỉ truy vấn dịch vụ Framework khi cần dữ liệu. Kết quả cục bộ không được đưa vào ngữ cảnh gửi cho mô hình. Lệnh mơ hồ có thể chọn lại bằng tên hoặc số thứ tự. Phản hồi từ mô hình không được thực thi như lệnh.

Các câu hỏi thông thường đi đến nguồn đang chọn. OpenViệt Cloud dùng 9Router cục bộ với một combo đặt tên chính xác `openviet-free`. Người vận hành kết nối nhà cung cấp và chọn model trong combo. Chỉ bật model được phép cung cấp cho thành viên. Trước khi có combo, dịch vụ báo chờ kết nối. Không tự chuyển sang model tính phí khác.

Chọn API cá nhân để dùng khóa và mã model riêng. Chỉ gửi hội thoại văn bản đang hiển thị tới nhà cung cấp đã chọn qua máy chủ. Không lưu khóa chat cá nhân trong trình duyệt hay cơ sở dữ liệu. Trợ lý bảng có cấu hình riêng theo docs/table-ai.md. Không chuyển tiếp lệnh MCP hoặc công cụ GIS.

### Công cụ và tiến trình

Ô chat hiện câu hỏi ngay khi gửi và nhận từng đoạn từ nguồn hỗ trợ streaming. Có thể dừng khi đang chờ. Lượt đã bắt đầu trả nội dung vẫn tính vào hạn mức. Câu trả lời bị ngắt không được đưa vào bộ nhớ. Cấu hình riêng cho ảnh và bảng nằm trong Cài đặt trò chuyện.

“Tổng hợp việc và thông báo” chạy trực tiếp trong phiên hiện tại. Với câu hỏi thông thường, OpenViệt Cloud có thể đề xuất tối đa năm bước đọc dữ liệu. Giao diện liệt kê từng bước để người dùng xác nhận. Chỉ các thao tác trong danh sách cho phép được thực thi. Máy chủ từ chối tên công cụ và tham số lạ. Không gửi kết quả công cụ trở lại mô hình.

Trong GIS nhúng, thử “Liệt kê lớp”, “Tìm đối tượng Đồng Nai” hoặc “Đối tượng đang chọn”. Cần cập nhật cả Framework và ứng dụng GIS dùng cùng phiên bản Workbench. Chỉ tìm trên các lớp có quyền đọc, đang hiển thị và đã tải trong dự án. Chọn một kết quả để định vị. Khi đang sửa dở, bản đồ giữ nguyên đối tượng hiện tại. Các thao tác này không chỉnh sửa dữ liệu và không cần khóa MCP.

### Ảnh, tài liệu và web

OpenViệt Cloud dùng kết nối chung của tổ chức triển khai. Mỗi lần gửi ảnh, trích đoạn hoặc truy vấn web dùng một lượt trong cùng hạn mức 100 lượt mỗi ngày. Khóa cá nhân là tùy chọn. Nhấn Chụp vùng rồi kéo trên trang để đính kèm vùng đã chọn. Esc để hủy. Khung nhúng, video và vùng mật khẩu bị loại trừ. Có thể dán ảnh từ clipboard. Cho phép tối đa ba ảnh PNG hoặc JPEG, 2 MiB mỗi ảnh và 4 MiB tổng cộng.

Đọc một tệp PDF có chữ, DOCX, XLSX, TXT, Markdown, JSON, CSV hoặc TSV, tối đa 10 MiB. Trình duyệt trích tối đa 32.000 ký tự và đọc tối đa 60 trang PDF. XLSX dùng giá trị đã lưu, không chạy công thức. Kiểm tra phần trích ở bước xem trước, nhất là tài liệu có nhiều bảng, cột ẩn và thông tin riêng tư. Chỉ phần trích đã xác nhận được gửi qua gateway. Bản quét có thể gửi dưới dạng ảnh.

Bật Web để tìm nguồn cho câu hỏi hiện tại. Gateway chỉ dùng thông tin trích dẫn HTTPS do nhà cung cấp trả về trong lượt tìm kiếm. Nếu không có nguồn, câu trả lời hiển thị cảnh báo. Nội dung tệp, ảnh và kết quả tìm web không tự động đưa vào lời nhắc tiếp theo hoặc bộ nhớ hội thoại. Các yêu cầu đó được chuyển qua 9Router đến nhà cung cấp AI đã cấu hình.

Đặt `attachments.mjs` cạnh `gateway.mjs` khi triển khai. Dùng cấu hình `router.nginx` tương ứng để cho phép tải ảnh. Đường dẫn `POST /router/assistant` yêu cầu phiên Framework, không dành cho khóa API ngoài.

## Bộ nhớ

Trong OpenViệt Cloud, nhập “Ghi nhớ: Tôi thích câu trả lời ngắn” để lưu một ghi chú. Mỗi thành viên có tối đa 10 ghi chú, mỗi ghi chú tối đa 300 ký tự. Nội dung được gửi cùng câu hỏi Cloud. Dùng nút Bộ nhớ để xem và quên từng mục. Không ghi thông tin bí mật vào hội thoại. Ghi chú độc lập với nút Xóa trò chuyện.

Lưu lịch sử mặc định tắt. Chat mới giữ tối đa 8 cuộc trò chuyện văn bản OpenViệt Cloud gần đây, mỗi cuộc tối đa 8 cặp hỏi đáp trong giới hạn dung lượng. Nhấn Lịch sử để tìm, mở lại hoặc xóa từng cuộc. Nếu bật lưu trong Bộ nhớ, các cuộc trò chuyện này và lượt chat hiện tại được mã hóa trên máy chủ. Tắt để xóa bản lưu trên máy chủ. Xóa trò chuyện chỉ xóa cuộc hiện tại. Bản nháp, lệnh điều hướng, tệp ảnh, khóa và hội thoại nguồn cá nhân không thuộc bộ nhớ. Khóa API ngoài không có quyền đọc hoặc ghi bộ nhớ. API ngoài không tự nhận ghi chú.

## API

Tạo khóa từ AI → Trò chuyện → API cho ứng dụng ngoài. Sao chép trước khi đóng. Đổi khóa hoặc thu hồi sẽ vô hiệu hóa khóa cũ. Dùng Bearer qua HTTPS, URL gốc `/router/v1`, GET `/models` và POST `/chat/completions` với model `openviet-free`, messages văn bản, stream false. Tối đa 20 tin nhắn và 16.000 ký tự, đầu ra tối đa 1.024 token. 401 cần đăng nhập hoặc cấp lại khóa, 429 hết lượt, 503 có thể do chưa cấu hình combo.

Mỗi tài khoản có 100 lượt trả lời miễn phí mỗi ngày, dùng chung cho chat và API ngoài. Hạn mức được đặt lại lúc 0 giờ Việt Nam. SQLite giữ số lượt theo mã băm tài khoản. Giao dịch đặt trước lượt và hoàn khi nhà cung cấp báo lỗi. Sự cố tiến trình giữa lúc xử lý có thể giữ lượt đã đặt. Khóa ngoài gắn với tổ chức nơi cấp, chỉ dùng cho gateway khi thành viên còn hoạt động. Không dùng khóa AI để truy cập nghiệp vụ.

## Vận hành

Bật bộ nhớ bằng một khóa ngẫu nhiên 32 byte dạng nhị phân, chỉ root được đọc, đặt ngoài kho mã nguồn. Dùng cấu hình bổ sung systemd trong `deploy/ai-gateway/memory.conf`. Phải giữ khóa riêng khi sao lưu hoặc chuyển máy. Mất khóa sẽ không thể đọc lại dữ liệu đã mã hóa. Không tạo lại khóa khi nâng cấp. Nếu chưa bật, API bộ nhớ trả 503, các chức năng khác vẫn dùng được.

Khi tin nhắn không có vai trò `system`, gateway thêm hướng dẫn giới thiệu OpenViệt AI cho gói miễn phí. Với combo chỉ có một model, đặt `OV_AI_FREE_MODEL` trong dịch vụ gateway theo đúng mã model đã kiểm tra trên 9Router. Cập nhật biến và khởi động lại dịch vụ khi đổi model. Để trống nếu combo có nhiều model hoặc chưa xác định được phiên bản. Biến này chỉ dùng cho lời giới thiệu. 9Router quyết định định tuyến qua `openviet-free`.

Chỉ xuất bản các đường dẫn trong deploy/ai-gateway/router.nginx qua HTTPS với vùng giới hạn ov_ai. Tách bảng quản trị 9Router trên loopback, bật yêu cầu API key, tắt log nội dung. Dùng một khóa nội bộ riêng cho gateway qua LoadCredential của systemd. Không cho người dùng tiếp cận cổng nội bộ. Dùng Node 22.23 hoặc mới hơn. Sao lưu riêng dữ liệu 9Router, SQLite, thư mục vault và khóa chủ. Kiểm thử hạn mức bằng `node --test deploy/ai-gateway/gateway.test.mjs` với nhà cung cấp giả lập.
