# Nghiên cứu SPEC 117

## 1. Vì sao bản web chép ảnh (đối chiếu mã main 8763f3b, 18/12/2026)
- **Tự lưu bật sẵn.** `apps/web/src/flycam/HostedFlycam.tsx` đặt `useState(!native)`, nên trên web ô Tự lưu bật ngay.
- **Khi chạy với Tự lưu, ảnh được ghi vào IndexedDB:**
  - `web()` gọi `begin()` trong `recovery.ts`.
  - `begin()` thực hiện `parts.add(source, [id, 'input'])`, trong đó `source.photos[].file` là các đối tượng File.
  - IndexedDB lưu Blob bằng cách chép byte vào hồ sơ trình duyệt, nên bản tự lưu chiếm thêm đúng bằng cỡ bộ ảnh. `job.sizes.input` cũng ghi đúng con số này.
  - `reopen()` yêu cầu `p.file instanceof File` mới chạy tiếp.
- **Lưu dự án trên web cũng chép ảnh.**
  - `saveProject()` trong `project.ts` dùng `showDirectoryPicker`, tạo `<id>.ovfly/images`.
  - Hàm này ghi từng ảnh bằng `write(dir, i + '.jpg', photo.file)`.
  - Dự án phiên bản 1 đọc ảnh lại từ images/.
- **Bản Windows không chép ảnh.**
  - `tools/flycam/desktop/preload.cjs` chuyển đường dẫn ảnh qua `webUtils.getPathForFile`.
  - `main.cjs` chỉ ghi `thumbs/<i>.jpg`. Lệnh `copyFile` duy nhất dùng cho Xuất sản phẩm.
  - Gói tải về ngày 16/12 (`OpenViet-Flycam-Windows-x64.zip`) cũng như vậy: đã đọc `resources/app/preload.cjs` và `main.cjs` trong gói.

## 2. Vì sao thiếu nút nhanh
- **Các bước Quy trình chỉ mở hộp thoại.**
  - Thanh công cụ dùng `['Quy trình', steps.slice(1)]`.
  - Mỗi bước gọi `setDialog(...)`: Căn ảnh…, Dựng điểm dày…, Tạo DEM…, Tạo Ortho…
- **Chạy tự động khó tìm.** `process('auto')` chỉ có ở chân hộp thoại Căn ảnh, và chỉ hiện khi `params.profile.stage === 'full'`.
- **Dừng và Chạy tiếp chỉ ở trình đơn.** `stopAction` và `resume` chỉ có trong trình đơn Quy trình, không có trên thanh công cụ.

## 3. File System Access API dùng trong spec
- **Lấy tham chiếu:** `showOpenFilePicker`, `showDirectoryPicker` và `DataTransferItem.getAsFileSystemHandle`. Hàm cuối chỉ gọi được trong `drop` hoặc `dragstart`.
- **Lưu tham chiếu:** FileSystemHandle lưu được trong IndexedDB.
- **Xin quyền:**
  - `queryPermission({mode})` trả về `granted`, `prompt` hoặc `denied`.
  - `requestPermission` cần thao tác của người dùng, và bị chặn trong iframe khác nguồn gốc.
- **Trình duyệt hỗ trợ:** chỉ có ở Chromium. Firefox và Safari không có hộp chọn, nên đi đường dự phòng.

## 4. Cụm anh
Chưa đo.

## 5. Cụm nut
Chưa đo.
