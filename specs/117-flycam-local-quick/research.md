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
Đo ngày 18/12/2026 trên i7, Chromium headless của Playwright 1.66 với `--disable-gpu`, `nice -n 10`.
- **Bộ ảnh:** 8 ảnh GPS 800×600 của e2e, dựng bằng `tools/flycam/fixture.py` rồi gắn EXIF GPS như flycam.wasm.
- **Cách đo:** đo trong trang, từ sự kiện click tới khung hình đầu tiên có nhãn tiến độ (Căn ảnh), hoặc có dòng "Đã dừng. Có thể chạy lại." (Dừng).
- **So sánh:** main 8763f3b và nhánh chạy liền nhau, mỗi bản 3 lần, ghi tải 1 phút từng lần. Tải gồm cả chính phép đo vì lúc đó Căn ảnh đang chạy worker.

| | main 8763f3b | nhánh claude/flycam-117-nut |
|---|---|---|
| Số cú bấm để bắt đầu Căn ảnh | 2: Căn ảnh… rồi Căn ảnh trong hộp thoại | 1: Căn ảnh trên thanh công cụ |
| Bấm → nhãn tiến độ, trung vị | 15,6 ms (14,1 / 15,6 / 17,7) | 10,7 ms (10,7 / 10,2 / 13,9) |
| Bấm Dừng → "Đã dừng…", trung vị | 13,2 ms, nút Dừng ở dòng trạng thái (9,2 / 13,2 / 15,8) | 22,2 ms, nút Dừng xử lý trên thanh công cụ (22,2 / 23,2 / 20,6) |
| Tải 1 phút từng lần | 3,41 / 3,41 / 4,41 | 4,94 / 5,59 / 6,50 |

- **e2e flycam.workbench trên nhánh** (tải 2,65 lúc bắt đầu): bấm → tiến độ 13 / 13 / 14 ms, dừng 18 / 13 / 16 ms. Ngưỡng SC-1173 là 300 ms và 2 s.
- **Chạy tự động trên thanh công cụ và trong hộp thoại:**
  - Cùng 8 sản phẩm: cloud.ply, dsm.png, dsm.tif, dtm.png, dtm.tif, ortho.png, ortho.tif, sparse.zip.
  - report.json cùng cấu trúc khóa.
  - 7/8 tệp trùng SHA-256. Riêng sparse.zip khác giữa hai lần chạy.
- **Máy chủ thử trong e2e:** flycam.workbench nay phục vụ trang bằng máy chủ HTTP cục bộ như flycam.wasm.
  - Playwright không chặn được yêu cầu từ worker con, ví dụ pair.worker do dense.worker tạo.
  - Khi chỉ dùng `route`, Dựng điểm dày báo "Không dựng được điểm dày", cả khi bấm nút trong hộp thoại.
  - Đây là giới hạn của bộ thử, không phải lỗi sản phẩm.
- **Chưa đo:** bản Windows (Electron). e2e flycam.desktop chỉ được sửa theo bố cục mới và chưa chạy, vì cần Electron và nhân Windows.
