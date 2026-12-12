# Ứng dụng OpenViet

Thư mục này là mã nguồn của một app độc lập. Có thể quản lý bằng Git riêng.
Cài `ovf-cli` và `ovf-server` cùng phiên bản trong cùng thư mục trên PATH.

```sh
ovf-cli app lint .
ovf-cli app test .
ovf-cli app dev .
```

Mở http://127.0.0.1:8080/api/apps để kiểm tra app. Dừng và chạy lại sau khi sửa.
Chế độ dev dùng bộ nhớ tạm. Đặt riêng `OVF_SDK_SECRET` nếu cần cấp token thử nghiệm.
Không lưu khóa hoặc token vào Git.

- Sửa nhãn, phiên bản và phụ thuộc trong `ovf.json`.
- Thêm biểu mẫu bằng `ovf-cli app add-doctype . Task --label "Công việc"`.
- Mỗi file `doctypes/<Name>.json` chứa một DocType. Đặt bài kiểm thử tại `tests/*.json`.
- Dùng `connect(origin, token)(doctype)` từ `client.mjs` để truy cập dữ liệu qua HTTP.
- Xuất module vào thư mục mới bằng `ovf-cli app build . --modules-dir ./dist/modules`.
  Nạp bằng `OVF_MODULES_DIR` khi khởi động Framework. Không ghi đè bản đã xuất.

Xem [hướng dẫn SDK](https://github.com/nguyentrieu210/OpenViet-Framework/blob/main/docs/app-sdk.md)
để chạy nhiều app và ký gói phát hành.
