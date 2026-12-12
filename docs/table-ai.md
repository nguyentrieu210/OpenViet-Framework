# OpenViet AI trên bảng dữ liệu

Tính năng này mở rộng máy chủ Framework và các bản ERP dùng cùng phiên bản `ovf-server`. Dùng đăng nhập OpenViet hiện hành. Quản trị viên cấu hình từng máy chủ. Theo mặc định không có nguồn nào được cấp và không có lệnh gửi dữ liệu đến OpenAI.

## Hai nguồn thanh toán

- Với nguồn tổ chức, đặt `OVF_AI_ORG_TENANT` bằng UUID của đúng một tổ chức và `OVF_AI_ORG_KEY_FILE` bằng đường dẫn tuyệt đối đến tệp khóa API OpenAI. Mọi tài khoản nội bộ được xác thực của tổ chức đó đều có thể sử dụng nguồn này. Chi phí tính vào dự án OpenAI do tổ chức cấu hình. Đặt giới hạn chi tiêu và theo dõi sử dụng ở cấp dự án. Gỡ cấu hình để ngừng cấp nguồn tổ chức.
- Với nguồn cá nhân, cung cấp `OVF_AI_VAULT_DIR` là thư mục bền vững riêng của UID chạy máy chủ, mode 0700 trên Linux. Đặt `OVF_AI_MASTER_FILE` bằng đường dẫn tuyệt đối đến tệp chứa đúng 32 byte ngẫu nhiên mã hóa base64 chuẩn. Tạo một lần bằng công cụ quản lý bí mật. Lưu riêng với thư mục dữ liệu và sao lưu khóa riêng. Khóa API cá nhân được mã hóa AES-256-GCM, ràng buộc với nền tảng, tổ chức và mã người dùng. Người dùng chịu phí trên dự án của khóa đã nhập.
- Mount tệp bí mật chỉ đọc cho đúng tiến trình, ngoài webroot. Dùng HTTPS, giữ nguyên Bearer, tắt ghi nội dung yêu cầu, phản hồi và tiêu đề xác thực trong proxy, APM và nhật ký. Đặt giới hạn tải lên ở proxy tối thiểu 6 MiB cho đường dẫn bảng. Không lưu khóa vào Git hay biến frontend.
- Giữ nguyên khóa chủ khi khởi động lại. Nếu mất khóa chủ, người dùng cần kết nối lại. Dữ liệu cá nhân hiện tách theo nền tảng và thư mục máy chủ. Không dùng chung tệp khóa chủ giữa các môi trường. Ngắt kết nối xóa bản lưu tại ứng dụng. Muốn thu hồi khóa ở nhà cung cấp, thực hiện trong dự án OpenAI.
- Tùy chọn `OVF_AI_MODEL`, mặc định `gpt-4.1-mini`. Chỉ dùng mô hình hỗ trợ Responses API và Structured Outputs. Hồ sơ ảnh hiện bật cho `gpt-4.1-mini`, `gpt-4.1`, `gpt-4o`, `gpt-4o-mini`. Kiểm tra kết nối đọc thông tin mô hình. Quyền suy luận và hạn mức được kiểm tra khi gọi thật.

## Hành vi API

Mọi đường dẫn dùng Bearer của OpenViet. Không trả khóa. Không tự đổi nguồn. Không dùng cookie ChatGPT.

| Đường dẫn | Hành vi |
| --- | --- |
| GET /api/ai/connection | Trả về provider, model, vision, can_connect, personal và organization |
| PUT /api/ai/connection | Nhận api_key, kiểm tra với OpenAI trước khi thay khóa cá nhân |
| DELETE /api/ai/connection | Xóa khóa cá nhân hiện tại |
| POST /api/ai/check | Kiểm tra source personal hoặc organization |
| POST /api/ai/table | Nhận source, mode ask/plan/edit, prompt và vùng chọn hoặc ảnh |

Vùng chọn gồm app, doctype, document_id nếu đã lưu, table, column, first_row tính từ 1 và cells là mảng chuỗi giá trị trên bản nháp. Giới hạn 100 ô, 1.024 byte mỗi ô, 16.000 byte toàn vùng và 2.000 byte cho lệnh. Bảng cần quyền đọc, xuất và tạo hoặc cập nhật. Cột số chỉ cho hỏi. Cột văn bản cho đề xuất sửa. Không tự ghi. Lưu phiếu vẫn qua API tài liệu, kiểm tra phiên bản và quyền như khi sửa bằng tay.

Có thể đính kèm images là mảng tối đa ba phần tử chứa mime và data base64 thuần, chỉ PNG hoặc JPEG. Mỗi ảnh tối đa 2 MiB, tổng 4 MiB, 4.096 pixel mỗi cạnh và 8 triệu điểm ảnh. Máy chủ giải mã và mã hóa lại ảnh trước khi gửi. Hỏi ảnh riêng chỉ dùng mode ask và bỏ toàn bộ trường vùng chọn.

Máy chủ gửi lệnh, chế độ, số dòng bắt đầu, các giá trị người dùng chọn và ảnh đính kèm cho OpenAI với store=false. Người dùng cần kiểm tra nội dung trước khi gửi. Hủy ở trình duyệt không đảm bảo nhà cung cấp ngừng tính phí cho yêu cầu đã nhận. Kết quả gồm answer, proposal theo dòng và events của các bước đã thực hiện. Sau khi có kết quả, máy chủ kiểm tra lại phiên, nguồn và quyền. Trình duyệt phải loại bỏ kết quả đã cũ. Chỉ áp dụng sau khi người dùng xác nhận.
