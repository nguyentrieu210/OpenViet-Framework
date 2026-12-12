# Google Drive và OneDrive trong OpenVietCloud

Quản trị viên cấp quyền một lần bằng `rclone config` cho tài khoản lưu trữ chuyên dụng. Với Google chọn loại `drive`, với Microsoft chọn `onedrive`. Chỉ tạo một remote trong mỗi tệp cấu hình. Hoàn tất sự đồng ý tại nhà cung cấp, dùng `rclone lsd` kiểm tra kết nối. Không gửi token cho trình duyệt OpenViet.

Gắn thư mục cấu hình riêng cho tiến trình API. Chỉ người dùng dịch vụ được đọc và cập nhật thư mục để rclone làm mới OAuth. Tách cấu hình giữa các môi trường. Không đưa tệp vào Git hoặc bản dựng. Dùng ổ riêng cho mỗi remote, giữ nguyên mã kho khi thay token và sao lưu cấu hình mã hóa ngoài máy chủ.

Ví dụ tệp của `OVF_CLOUD_PROVIDERS_FILE` sau khi thay mã tổ chức

```json
{"providers":[
  {"id":"gdrive","label":"Google Drive","tenants":["11111111-1111-4111-8111-111111111111"],
   "storage":{"type":"google_drive","remote":"google","config":"/run/ovf/google/rclone.conf"}},
  {"id":"onedrive","label":"OneDrive","tenants":["11111111-1111-4111-8111-111111111111"],
   "storage":{"type":"one_drive","remote":"microsoft","config":"/run/ovf/microsoft/rclone.conf"}}
]}
```

Tệp nằm trong `OpenViet/<mã kho>/<tổ chức>/`. Giới hạn 5 MiB mỗi tệp. Chỉ dùng thư mục này cho tệp do ứng dụng quản lý vì đối soát có thể dọn tệp mồ côi. Kiểm tra tải lên, đọc lại sau khi khởi động lại, xóa tệp thử và quyền tổ chức khác trước khi đổi kho mặc định. Khi mất quyền, cấp lại quyền cho đúng tài khoản cũ. Bản phát hành cũ chưa hiểu hai loại kho này, cần giữ phiên bản đọc được dữ liệu trong thời gian phục hồi.
