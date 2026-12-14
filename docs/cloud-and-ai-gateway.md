# Tệp cá nhân và cổng AI

## Cloud

Tệp của tôi lưu trực tiếp theo tổ chức và chủ sở hữu. Chọn nhiều tệp hoặc kéo vào thư mục để tải. Giới hạn hiện tại là 5 MiB mỗi tệp, 500 mục và 250 MiB mỗi thành viên trong tổ chức, 5.000 mục và 2 GiB mỗi tổ chức. Thùng rác vẫn chiếm dung lượng. Chỉ xóa thư mục trống. Khôi phục về thư mục gốc riêng tư.

Chủ tệp có thể cấp quyền đọc cho cả tổ chức hoặc cho tối đa 32 thành viên bằng mã lấy ở Được chia sẻ. Thành viên được chia sẻ có thể tải xuống. Thu hồi không thể xóa bản đã tải về. Thư mục là riêng tư. Tệp ứng dụng dùng quyền của phiếu như trước.

Migration 0033 lưu metadata và nội dung trong PostgreSQL có FORCE RLS. Sao lưu dữ liệu cá nhân bằng sao lưu đầy đủ cơ sở dữ liệu. Bản xuất tài liệu nghiệp vụ không chứa tệp cá nhân, hạn mức AI hay khóa.

## Trò chuyện

Mở AI, chọn Trò chuyện. OpenViệt Cloud dùng 9Router cục bộ với một combo đặt tên chính xác `openviet-free`. Người vận hành kết nối nhà cung cấp và chọn model trong combo. Chỉ bật model được phép cung cấp cho thành viên. Trước khi có combo, dịch vụ báo chờ kết nối. Không tự chuyển sang model tính phí khác.

Chọn API cá nhân để dùng khóa và mã model riêng. Chỉ gửi hội thoại văn bản đang hiển thị tới nhà cung cấp đã chọn qua máy chủ. Không lưu khóa chat cá nhân trong trình duyệt hay cơ sở dữ liệu. Trợ lý bảng có cấu hình riêng theo docs/table-ai.md. Không chuyển tiếp lệnh MCP hoặc công cụ GIS.

## API

Tạo khóa từ AI → Trò chuyện → API cho ứng dụng ngoài. Sao chép trước khi đóng. Đổi khóa hoặc thu hồi sẽ vô hiệu hóa khóa cũ. Dùng Bearer qua HTTPS, URL gốc `/router/v1`, GET `/models` và POST `/chat/completions` với model `openviet-free`, messages văn bản, stream false. Tối đa 20 tin nhắn và 16.000 ký tự, đầu ra tối đa 1.024 token. 401 cần đăng nhập hoặc cấp lại khóa, 429 hết lượt, 503 có thể do chưa cấu hình combo.

Mỗi tài khoản có 100 lượt trả lời miễn phí mỗi ngày, dùng chung cho chat và API ngoài. Hạn mức được đặt lại lúc 0 giờ Việt Nam. SQLite giữ số lượt theo mã băm tài khoản. Giao dịch đặt trước lượt và hoàn khi nhà cung cấp báo lỗi. Sự cố tiến trình giữa lúc xử lý có thể giữ lượt đã đặt. Khóa ngoài gắn với tổ chức nơi cấp, chỉ dùng cho gateway khi thành viên còn hoạt động. Không dùng khóa AI để truy cập nghiệp vụ.

## Vận hành

Khi tin nhắn không có vai trò `system`, gateway thêm hướng dẫn giới thiệu OpenViệt AI cho gói miễn phí. Với combo chỉ có một model, đặt `OV_AI_FREE_MODEL` trong dịch vụ gateway theo đúng mã model đã kiểm tra trên 9Router. Cập nhật biến và khởi động lại dịch vụ khi đổi model. Để trống nếu combo có nhiều model hoặc chưa xác định được phiên bản. Biến này chỉ dùng cho lời giới thiệu. 9Router quyết định định tuyến qua `openviet-free`.

Chỉ xuất bản các đường dẫn trong deploy/ai-gateway/router.nginx qua HTTPS với vùng giới hạn ov_ai. Tách bảng quản trị 9Router trên loopback, bật yêu cầu API key, tắt log nội dung. Dùng một khóa nội bộ riêng cho gateway qua LoadCredential của systemd. Không cho người dùng tiếp cận cổng nội bộ. Dùng Node 22.23 hoặc mới hơn. Sao lưu riêng dữ liệu 9Router, SQLite, thư mục vault và khóa chủ. Kiểm thử hạn mức bằng `node --test deploy/ai-gateway/gateway.test.mjs` với nhà cung cấp giả lập.
