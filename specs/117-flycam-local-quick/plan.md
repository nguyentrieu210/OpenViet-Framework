# Kế hoạch SPEC 117: Flycam giữ ảnh tại chỗ và chạy nhanh một chạm

- Hai cụm chạy song song, mỗi cụm một nhánh: **anh** (giữ ảnh tại chỗ) và **nut** (nút chạy nhanh).
- Cả hai cụm đều sửa HostedFlycam.tsx và project.ts, nhưng ở các vùng khác nhau (bảng dưới). Cụm nào gộp sau thì rebase lên main rồi kiểm lại.
- Viết mã mới ngắn nhất đáp ứng FR và SC. Không thêm thư viện.

Verification: node scripts/verify-flycam-perf.mjs

Lệnh trên của SPEC 116 dùng chung cho mọi cụm Flycam.
- **Luôn chạy:** kiểm thử đơn vị Flycam và `tsc --noEmit` của apps/web.
- **Khi đổi apps/web hoặc e2e/flycam*:** dựng flycam.html vào thư mục tạm, rồi chạy các e2e sau:
  - flycam.local;
  - flycam.workbench;
  - flycam.viewer;
  - flycam.wasm (gồm compute, chạy tiếp và S3).
- **Python cho e2e:** các e2e cần `python` có numpy, OpenCV, Pillow và rasterio đứng đầu PATH. Trên i7, đặt `PATH=$HOME/ov/flycam-env/bin:$PATH`.

## Cụm và tệp
| Cụm | Task | Tệp được sửa | Vùng trong HostedFlycam.tsx |
|---|---|---|---|
| anh | T010–T013 | `apps/web/src/flycam/handles.ts` (mới), photos.ts, recovery.ts, project.ts (lưu và mở dự án), HostedFlycam.tsx, SavedFlights.tsx, `scripts/flycam.test.mjs`, `e2e/flycam.local.mjs`, `e2e/flycam.resume.mjs`, research.md mục Cụm anh | ô chọn ảnh và thư mục, kéo thả, `add`, `load`, `web`, `process` (phần lưu), ô Tự lưu, Chạy tiếp |
| nut | T020–T021 | HostedFlycam.tsx, Settings.tsx, project.ts (chỉ kiểu Profile và kiểm tra trường `after`), `scripts/flycam-ui.test.mjs`, `scripts/flycam.test.mjs`, `e2e/flycam.workbench.mjs`, research.md mục Cụm nut | `steps`, `stopAction`, `resume`, `menus`, `Toolbar`, `nodes`, lời gọi sau `add` |

- Mỗi cụm chỉ sửa dòng task của mình trong tasks.md và mục của mình trong research.md.
- Không sửa spec.md hay plan.md. Khoảng trống mới ghi thành task riêng.

## Thiết kế gợi ý cho cụm anh
- **handles.ts gom mọi thứ của File System Access API.**
  - Hàm duyệt thư mục trả về File kèm đường dẫn, xếp đúng thứ tự như `orderedFlight` hiện nay.
  - Hàm xin quyền: `queryPermission`, rồi `requestPermission` trong cú bấm.
  - Hàm đọc lại ảnh: lấy File từ tham chiếu, kiểm tra cỡ, thời điểm sửa và SHA-256.
  - Kho tham chiếu thư mục trong IndexedDB theo id dự án.
- **Mã gọi API kiểm tra hàm có tồn tại.** Không có thì đi đường cũ.
- **Photo** giữ `file: File` như hiện nay để mã xử lý không đổi. Tham chiếu là trường tùy chọn mới.
- **Bản tự lưu:**
  - Ảnh liên kết: phần `input` lưu Photo không có `file`, kèm tham chiếu.
  - `reopen` dựng lại `file` qua handles.ts trước khi xử lý.
  - Tham chiếu FileSystemHandle lưu được trong IndexedDB bằng structured clone.
- **e2e:**
  - Ghi ảnh vào `navigator.storage.getDirectory()`, rồi gán `window.showDirectoryPicker` trả về thư mục đó.
  - Đo `estimate().usage` ngay trước và sau lần chạy, nên ảnh đã nằm trong OPFS không bị tính vào mức tăng.

## Thiết kế gợi ý cho cụm nut
- **Action mới:**
  - `align.run` và `auto.run` gọi `process('align')` và `process('auto')`.
  - Trường `off` lấy lý do từ `reason` và `blocked` hiện có.
  - Chạy tự động thêm lý do "Thiết lập đang chọn Chỉ căn ảnh" khi `profile.stage === 'align'`.
- **Nhóm Quy trình trên Toolbar:** Chạy tự động, Căn ảnh, Dựng điểm dày…, Tạo DEM…, Tạo Ortho…, Chạy tiếp (khi có), Dừng xử lý, Xuất…
- **Trình đơn Quy trình** giữ Căn ảnh… và thêm các lệnh chạy ngay.
- **Tự chạy sau khi thêm ảnh:** chỉ chạy khi lần `add` thành công và không bị chặn. Không thêm phím tắt mới.

## Đo
Mọi số đo trên i7 dùng `nice -n 10` và `withchrome`.
- **Trước mỗi bước nặng:** kiểm tra `uptime` và `df -h /`. Không tải dữ liệu khi đĩa trống dưới 5 GB.
- **Dữ liệu:** dữ liệu mỗi bộ ≤ 600 MB và xóa sau khi đo.
- **Cách lấy số:** mỗi số là trung vị 3 lần, ghi tải 1 phút từng lần. So main 8763f3b và nhánh chạy liền nhau.
- **Ghi kết quả:** các số ghi vào research.md, mục của cụm.
