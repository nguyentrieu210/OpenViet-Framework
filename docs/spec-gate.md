# Làm việc theo task

Bản cài trên i7 dùng [GitHub Spec Kit](https://github.com/github/spec-kit/tree/v1.5.0) 1.5.0 trong tài khoản phát triển, tích hợp Codex với script Bash. Giữ công cụ sinh tự động tại môi trường dev. Quy tắc dự án nằm tại AGENTS.md. Không cài vào production.

1. Ở checkout dev riêng, kiểm tra `specify --version`, `specify check` và `git config --get core.hooksPath`. Checkout mới dùng `specify init` với `--integration codex --integration-options="--skills" --script sh` vào thư mục trống rồi thêm phần sinh còn thiếu, giữ constitution hiện có. Sau khi xem mã hook, dùng `git config --local core.hooksPath .githooks` nếu chưa có hook khác. Không thay hook hiện có của người dùng.
2. Dùng Spec Kit để kiểm tra bộ hồ sơ trước khi sửa. Chọn một task được giao trong một checkout riêng. Ví dụ dưới đây cho phép viết ca đối chiếu đầu tiên. Task kiểm kê chỉ cho phép tệp kiểm thử và biên bản. Nếu có sai lệch, lập task sửa riêng và chạy lại ca đó.
3. Sau khi stage đúng các tệp liên quan, chạy lệnh Verification của plan. Hook kiểm tra lại task, danh sách tệp và nội dung ngay trước commit. Nếu dùng trình tạo commit qua API, chạy bước commit của gate thủ công và đối chiếu Git tree với cây đã kiểm. Kết thúc phiên bằng lệnh finish.

```sh
export SPECIFY_FEATURE_DIRECTORY="$PWD/specs/029-gis-parity"
.specify/scripts/bash/check-prerequisites.sh --json --require-spec --require-tasks --include-tasks
node scripts/spec-gate.mjs start specs/029-gis-parity T003
node scripts/spec-gate.mjs status
# Sau khi viết và stage ca thử
node scripts/spec-gate.mjs verify node scripts/verify-gis.mjs
node scripts/spec-gate.mjs commit
# Sau khi ghi commit
node scripts/spec-gate.mjs finish
```

Mỗi dòng task có mã T, ít nhất một FR hoặc SC có trong spec, đường dẫn tệp chính xác giữa dấu backtick và hậu tố `| check: tên phép kiểm`. Kế hoạch nêu một lệnh Verification dùng đối số đơn giản. Agent đọc lệnh trước khi chạy. Gate so khớp đối số, không tự chạy chuỗi lệnh trong Markdown. Đổi hồ sơ, tệp đã stage, HEAD hoặc sửa lại cùng tệp sau test đều buộc xác nhận lại. Gộp task chỉ khi tích hợp các phần được giao trong cùng phiên. Không tự thêm phạm vi để vượt lỗi.

Hook Codex tại .codex/hooks.json truyền nhiệm vụ cho phiên và agent con, từ chối apply_patch sai phạm vi khi máy chạy Codex đã nạp và tin cậy hook. Tích hợp từ xa qua MCP, ghi trực tiếp từ shell, Git API và checkout khác không được kiểm soát tại thời điểm ghi bởi hook này. Git pre-commit chỉ áp dụng tại checkout bật hook. Đây là kiểm soát quy trình phát triển, quyền dữ liệu vẫn do máy chủ kiểm tra.

Bộ đối chiếu cần kho OpenVietGis tại ../legacy-gis hoặc OVF_LEGACY_GIS, mốc 0c49d376. Khi chạy lẻ, đặt OVF_GIS_DIST tới bundle web dev vừa dựng. Bộ tích hợp cần OVF_SPATIAL_DIR, Chromium dev và phụ thuộc đã cài. Dùng `node scripts/verify-gis-parity.mjs --accept` để kiểm tra sự hiện diện các ca và báo cáo trước khi duyệt thủ công. Không dùng kết quả kiểm danh mục để tuyên bố đạt tương đương.
