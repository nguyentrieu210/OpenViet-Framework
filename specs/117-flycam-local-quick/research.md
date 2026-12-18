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
Đo ngày 18/12/2026 trên i7 (8 nhân, 15 GB), Chromium không giao diện (`withchrome`).
- **Bộ đo:** `node e2e/flycam.resume.mjs <dist> <thư mục ảnh> [input]`.
  - Ảnh: 16 ảnh 4000×3000 của `make-data.py`, nhân thành 176 tệp như SC-1169. Thêm 2 byte sau mỗi ảnh để SHA-256 khác nhau. Tổng 416 336 074 byte (397 MiB).
  - Tự lưu bật. Căn ảnh ở mức Tiết kiệm, dừng ở Tìm điểm, rồi đo phần `input` và mức tăng `navigator.storage.estimate().usage`. Sau đó đo Lưu dự án vào một thư mục OPFS thay cho `showDirectoryPicker`.
- **Hai bên:**
  - main 8763f3b chỉ có ô chọn thư mục, nên nhập bằng ô đó (`input`).
  - Nhánh nhập bằng Chọn thư mục, dùng thư mục OPFS thay cho hộp chọn. Sau đó lưu thêm một lần với Chép ảnh vào dự án.
- **Cách chạy:** hai bên chạy xen kẽ, liền nhau (main, nhánh, main, nhánh…), mỗi bên 3 lần, lấy trung vị. Tải 1 phút ghi lúc bắt đầu từng lần: main 1,38 / 1,68 / 3,34; nhánh 2,10 / 1,86 / 4,69.
- **Một lần chạy hỏng:** lần 3 của nhánh, lần đầu ở tải 2,16, quá hạn 5 s của bộ đo khi chờ nhập xong 176 ảnh. Đã nâng hạn chờ của bộ đo lên 120 s rồi chạy lại cả cặp thứ 3.

| SC-1171, 176 ảnh | main 8763f3b | nhánh | Ngưỡng |
|---|---|---|---|
| Phần `input` của bản tự lưu | 416 889 565 B (cả 3 lần) | 564 763 B (cả 3 lần), 3,1 KiB mỗi ảnh | ≤ 16 KiB × 176 + 64 KiB = 2 949 120 B: đạt |
| Blob ảnh gốc trong `input` | 176 Blob, 416 336 074 B | 0 | 0: đạt |
| Mức tăng `usage` | 416 908 902 B | 572 686 B | ≤ các phần (564 763 B) + 2 MiB: đạt |

| SC-1172, 176 ảnh | main 8763f3b | nhánh | Ngưỡng |
|---|---|---|---|
| Thời gian Lưu dự án | 1383 ms (1383, 1355, 1938) | 880 ms (880, 858, 896) | ≤ 2 s: đạt |
| .ovfly | phiên bản 1, 177 tệp, 416 354 054 B, có images/ | phiên bản 3, 177 tệp (project.json và 176 thumbs/), 555 781 B, không có images/ | ≤ 5 MiB, không images/: đạt |
| Chép ảnh vào dự án | (không có) | 1338 ms (1338, 1336, 1339). Phiên bản 1 gồm 177 tệp, 416 354 054 B | giống main: đạt |

- **Chép ảnh vào dự án giống main.** Cả 6 lần có cùng băm project.json bỏ id (`1fae463051406ac0`) và cùng băm danh sách SHA-256 của images/ (`0f4b4c11f801325a`).
- **e2e 8 ảnh, `e2e/flycam.resume.mjs`, gọi từ `e2e/flycam.wasm.mjs`.** Dự án phiên bản 3 có ảnh trong thư mục OPFS.
  - Bản tự lưu: `input` 53 665 B, các phần 1 943 065 B, `usage` tăng 1 893 591 B. Không có Blob nào ngoài ảnh thu nhỏ.
  - Chạy tiếp sau khi tải lại và khởi động lại không phải chọn ảnh.
  - Bốn tệp kết quả cùng SHA-256 như lần chạy tham chiếu, là lần mở dự án phiên bản 1 qua ô chọn thư mục. report.json trùng ở registered, total, ties, cameras và fit.
  - Ảnh sửa và ảnh xóa được nêu đúng tên. Thư mục khác SHA-256 bị từ chối, thư mục đúng thì mở lại được.
  - Khi xóa ba hàm API: bản tự lưu không có byte ảnh, và Chạy tiếp đòi chọn lại ảnh qua ô Thư mục ảnh gốc. Bật Chép ảnh vào trình duyệt thì chép 8 ảnh. Bản tự lưu kiểu main (có byte ảnh, không có cờ liên kết) vẫn Chạy tiếp.
- **e2e `e2e/flycam.local.mjs`, 4 ảnh trong 2 thư mục con.**
  - Chọn thư mục qua OPFS cho danh sách giống ô chọn thư mục.
  - Chọn ảnh dùng `showOpenFilePicker`. Kéo thả không có handle thì nhận tệp thường.
  - Lưu phiên bản 3 và mở lại trong cùng hồ sơ không phải chọn ảnh. Mở trong hồ sơ mới thì chọn thư mục ảnh một lần.
  - Ảnh đổi được nêu tên. Chép ảnh vào dự án ra phiên bản 1, có images/ đúng byte.
- **Chưa kiểm:**
  - Hộp chọn và hộp hỏi quyền thật của Chrome hay Edge. `prompt`, `denied` và `requestPermission` chỉ kiểm bằng tham chiếu giả trong `scripts/flycam.test.mjs`.
  - Kéo thả thật có `getAsFileSystemHandle` (chỉ có kiểm thử đơn vị).
  - Firefox và Safari thật: chỉ giả lập bằng cách xóa API.
  - Bản Windows từ chối phiên bản 3: chỉ kiểm thử đơn vị.
  - Thời gian mở lại dự án phiên bản 3 với 176 ảnh.

### Sửa theo review PR #89 (T015, 18/12/2026)
- **Bản Windows mất liên kết ảnh.** Trang file:// của Electron cũng có hộp chọn của trình duyệt, nhưng File lấy từ `getFile()` không có đường dẫn đĩa, nên `webUtils.getPathForFile` trả về chuỗi rỗng.
  - Chọn ảnh, Chọn thư mục, Ctrl+O và kéo thả trên bản Windows nay dùng ô chọn tệp và tệp thường như trước SPEC 117.
  - e2e `flycam.local.mjs` giả cầu nối Windows trong Chromium. Trước khi sửa, Chọn thư mục gọi `showDirectoryPicker` và không mở ô chọn tệp. Sau khi sửa, ô chọn tệp mở và không hàm API nào được gọi.
- **Chọn lại thư mục ảnh với tên trùng.** Ảnh DJI đánh số lại ở mỗi thư mục chuyến bay. Trước đây mỗi tên chỉ giữ một tệp, nên chọn thư mục cha bị từ chối.
  - Nay mọi tệp cùng tên đều được thử theo SHA-256, mỗi tệp băm tối đa một lần.
  - Kiểm thử đơn vị: hai chuyến bay cùng có DJI_0001.JPG. Trước khi sửa báo "Thư mục đã chọn thiếu ảnh…". Sau khi sửa khớp đúng cả hai và chỉ băm 2 lần.
- **Chép ảnh vào dự án sau khi đã lưu.** Tích ô nay bỏ trạng thái Đã lưu, nên Lưu dự án ghi được phiên bản 1. Trước khi sửa, e2e dừng vì nút Lưu dự án mờ với lý do "Đã lưu". Bộ đo không còn phải đổi tên dự án rồi đổi lại.
- **Bản tự lưu nhớ thư mục chọn lại.** Sau khi chọn lại thư mục ảnh, phần `input` ghi tham chiếu mới.
  - e2e chạy tiếp: tải lại trang rồi Mở kết quả đã lưu chạy luôn, không hỏi lại. Trước khi sửa, e2e dừng ở bước này.
- **Nhãn bản lưu.** Ảnh nạp qua ô chọn tệp mà không chép thì ghi "Cần chọn lại ảnh", thay cho "Ảnh liên kết". Bản lưu có thêm cờ `lost`.
- **Cho phép đọc ảnh gốc.** Nút chỉ hỏi những tham chiếu còn `prompt`, vì một câu trả lời có thể cấp quyền cho tất cả. Gặp `SecurityError` khi hết kích hoạt của cú bấm thì dừng, phần còn lại chờ cú bấm sau.
  - Kiểm thử đơn vị: ba tệp cùng được cấp trong một câu trả lời thì chỉ hỏi 1 lần, trước đây hỏi 3 lần.
  - Chưa thử trên Chrome có giao diện sau khi khởi động lại. Ảnh chọn bằng Chọn ảnh có mỗi tệp là một tham chiếu, nên có thể vẫn cần vài cú bấm.
- **Đo lại phần đổi được** (chỉ nhánh, vì main không có ô Chép ảnh vào dự án). Bộ 176 ảnh như trên, 3 lần liền nhau, tải 1 phút lúc bắt đầu 1,58 / 1,67 / 1,49.
  - Chép ảnh vào dự án, tích sau khi đã lưu phiên bản 3: 1336 ms (1338, 1333, 1336). Băm project.json bỏ id `1fae463051406ac0` và băm images/ `0f4b4c11f801325a`, trùng main ở cả 3 lần.
  - Lưu dự án phiên bản 3: 868 ms (868, 868, 864). Phần `input` vẫn 564 763 B. Mức tăng `usage` 572 693 B, hơn 7 B do cờ `lost`.
- **Chưa kiểm:** gói Electron thật trên Windows, vì e2e chỉ giả cầu nối trong Chromium. Thời gian Chọn lại thư mục khi thư mục cha có nhiều chuyến bay trùng tên.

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

- **e2e trên nhánh** (tải 2,65 lúc bắt đầu): bấm → tiến độ 13 / 13 / 14 ms, dừng 18 / 13 / 16 ms. Ngưỡng SC-1173 là 300 ms và 2 s. Các lượt chạy này nay nằm ở e2e/flycam.quick.mjs (mục 5.1).
- **Chạy tự động trên thanh công cụ và trong hộp thoại:**
  - Cùng 8 sản phẩm: cloud.ply, dsm.png, dsm.tif, dtm.png, dtm.tif, ortho.png, ortho.tif, sparse.zip.
  - report.json cùng cấu trúc khóa.
  - 7/8 tệp trùng SHA-256. Riêng sparse.zip khác giữa hai lần chạy.
- **Máy chủ thử trong e2e:** flycam.quick phục vụ trang bằng máy chủ HTTP cục bộ như flycam.wasm. flycam.workbench trở lại cách của main (`route`), vì không còn chạy xử lý.
  - Playwright không chặn được yêu cầu từ worker con, ví dụ pair.worker do dense.worker tạo.
  - Khi chỉ dùng `route`, Dựng điểm dày báo "Không dựng được điểm dày", cả khi bấm nút trong hộp thoại.
  - Đây là giới hạn của bộ thử, không phải lỗi sản phẩm.
- **Chưa đo:** bản Windows (Electron). e2e flycam.desktop chỉ được sửa theo bố cục mới và chưa chạy, vì cần Electron và nhân Windows.

### 5.1. Sửa theo review PR #88 (18/12/2026)
Mỗi lỗi được dựng lại trước khi sửa bằng một kịch bản dò (không commit) trên bản dựng a263c16 và bản sửa. Cả hai chạy trên i7 với 8 ảnh GPS của e2e, tải 1 phút 0,69 và 1,04 lúc bắt đầu.

| Lỗi review | a263c16 | Bản sửa |
|---|---|---|
| Đổi Sau khi thêm ảnh sau khi căn 8/8 ảnh | Mô hình 3D mờ, Dựng điểm dày… "Căn ảnh trước", cây về "Sẵn sàng" | Mô hình 3D, Dựng điểm dày… và "8/8 ảnh" giữ nguyên |
| Đổi Sau khi thêm ảnh khi có bản dở | Nút Chạy tiếp mất (1 → 0) | Chạy tiếp còn (1 → 1) |
| Chọn Sau khi thêm ảnh trước lần thêm ảnh đầu | Căn ảnh… mờ, không mở được; thêm 8 ảnh không chạy (0 lần) | Chọn được; thêm 8 ảnh thì căn đúng 1 lần, Mốc đo vẫn "GPS ảnh" |
| Bỏ bộ ảnh khỏi phiên rồi mở lại Thiết lập | Không mở được khi chưa có ảnh | Vẫn là lựa chọn cũ |
| Ctrl+K gõ "Căn ảnh" | Hai mục cùng tên "Căn ảnh" | "Căn ảnh" (chạy ngay) và "Căn ảnh…" (hộp thoại) |
| Enter trên Chạy tiếp của thanh công cụ | Tiêu điểm rơi về `<body>` | Tiêu điểm ở lại Chạy tiếp, nút mờ "Đang xử lý" |

- **Cách sửa:**
  - Sau khi thêm ảnh chỉ lưu vào params và đánh dấu dự án chưa lưu. Không qua `change()`, nên kết quả, mô hình và Chạy tiếp còn nguyên.
  - Căn ảnh… chỉ mờ khi đang xử lý. Cây cũng mở hộp thoại đó.
  - Bỏ bộ ảnh khỏi phiên giữ `after`.
  - Tự chọn GPS khi thêm ảnh nay chỉ xét phần tham chiếu chưa bị đổi (`params.ref === defaults.ref`). Trước đây xét cả params, nên chọn Sau khi thêm ảnh trước sẽ làm mất bước tự chọn GPS.
  - Ctrl+K giữ dấu … như trình đơn.
  - Chạy tiếp ở lại thanh công cụ và trình đơn, mờ đi khi đang chạy.
- **Tách e2e:**
  - Các lượt chạy SPEC 117 chuyển từ flycam.workbench sang e2e/flycam.quick.mjs. Tệp này cần `python` có gói fixture, như flycam.wasm.
  - verify-flycam-perf.mjs chạy thêm tệp này.
  - Không có `python` trên PATH: flycam.workbench của a263c16 in "PASS … layout" rồi thoát mã 1 (`spawnSync python ENOENT`). Bản sửa thoát mã 0.
- **e2e flycam.quick trên i7:**
  - Trên bản dựng a263c16: thoát mã 1 ở bước Ctrl+K, không có mục "Căn ảnh…".
  - Trên bản sửa: đạt trong 34 s, tải 1,71 lúc bắt đầu và 3,13 lúc xong.
  - Bấm → tiến độ 13 / 14 / 14 ms, dừng 17 / 14 / 13 ms.
  - Cùng 8 sản phẩm giữa nút trên thanh công cụ và nút trong hộp thoại. Riêng sparse.zip khác SHA-256, như lần đo trước.
- **Không đo lại** bảng so main ở mục 5, vì bản sửa không đổi đường từ cú bấm tới xử lý hay tới Dừng.
