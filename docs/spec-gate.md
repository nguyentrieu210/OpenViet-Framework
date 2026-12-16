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
# Sau khi rà nguồn, gom đủ thay đổi và stage cả đợt
node scripts/spec-gate.mjs review ready "Đã đối chiếu nguồn và xử lý đủ các luồng được giao trong đợt này."
node scripts/spec-gate.mjs verify node scripts/verify-gis.mjs
# Đọc kết quả, đối chiếu toàn bộ yêu cầu và lên cụm kế tiếp nếu còn việc
node scripts/spec-gate.mjs review next "T004 kiểm lại hai hàng công cụ sau khi kéo và mở lại dự án."
node scripts/spec-gate.mjs commit
# Sau commit, chuyển ngay sang nhóm tiếp theo bằng start.
# Chỉ dùng finish sau khi đã chọn done và ghi đúng commit cuối.
```

Mỗi dòng task có mã T, ít nhất một FR hoặc SC có trong spec, đường dẫn tệp chính xác giữa dấu backtick và hậu tố `| check: tên phép kiểm`. Kế hoạch nêu một lệnh Verification dùng đối số đơn giản. Agent đọc lệnh trước khi chạy. Gate so khớp đối số, không tự chạy chuỗi lệnh trong Markdown. Đổi hồ sơ, tệp đã stage, HEAD hoặc sửa lại cùng tệp sau test đều buộc xác nhận lại. Gộp task chỉ khi tích hợp các phần được giao trong cùng phiên. Không tự thêm phạm vi để vượt lỗi.

Hook Codex tại .codex/hooks.json truyền nhiệm vụ cho phiên và agent con, từ chối apply_patch sai phạm vi khi máy chạy Codex đã nạp và tin cậy hook. Tích hợp từ xa qua MCP, ghi trực tiếp từ shell, Git API và checkout khác không được kiểm soát tại thời điểm ghi bởi hook này. Git pre-commit chỉ áp dụng tại checkout bật hook. Đây là kiểm soát quy trình phát triển, quyền dữ liệu vẫn do máy chủ kiểm tra.

Bộ đối chiếu cần kho OpenVietGis tại ../legacy-gis hoặc OVF_LEGACY_GIS, mốc 0c49d376. Khi chạy lẻ, đặt OVF_GIS_DIST tới bundle web dev vừa dựng. Bộ tích hợp cần OVF_SPATIAL_DIR, Chromium dev và phụ thuộc đã cài. Dùng `node scripts/verify-gis-parity.mjs --accept` để kiểm tra sự hiện diện các ca và báo cáo trước khi duyệt thủ công. Không dùng kết quả kiểm danh mục để tuyên bố đạt tương đương.

## Gom đợt và rà trước báo cáo

Trước khi báo cáo, rà yêu cầu gốc, ảnh, mã tham chiếu và những luồng liên quan. Mở rộng kế hoạch và spec theo thiếu sót có bằng chứng trong phạm vi được giao. Nếu còn việc được phép, tiếp tục làm trọn cụm ngay, đừng dừng để hỏi có làm tiếp không. Viết xong cả mã và ca thử, stage cả đợt, chạy review ready với ghi chú đối chiếu rồi mới verify chung một lượt. Nếu lỗi, gom sửa và xác minh lại. Tôn trọng lệnh dừng, yêu cầu chỉ đọc và ranh giới quyền. Ghi review blocked khi thực sự bị chặn.

Thay ghi chú ví dụ bằng kết quả cụ thể. Còn thiếu trong phạm vi thì cập nhật spec và task được phép, chọn lại cả nhóm và tiếp tục trước khi đánh dấu ready. Lệnh `node scripts/spec-gate.mjs review blocked "lý do cụ thể và việc còn lại"` cho phép báo vướng, không cho xác minh hoặc commit. Mỗi lần thay đổi cây đã stage cần review lại. Gate kiểm nội dung Git, không thể tự xác nhận chất lượng nhận xét.

SessionStart, SubagentStart và UserPromptSubmit truyền quy tắc cho phiên đã nạp hook. PreToolUse lọc các lệnh test và build thường gặp. Stop và SubagentStop khi còn task chưa kiểm xong yêu cầu rà tiếp, bỏ qua lần lặp đã có stop_hook_active để tránh vòng lặp vô hạn. Không tự tạo quyền, không ngăn lệnh dừng của người dùng. Hook cần được tin cậy tại nơi chạy Codex. Checkout khác, lệnh từ xa hoặc chương trình gọi gián tiếp có thể không đi qua hook. Bước verify của gate vẫn yêu cầu review đúng cây.

Sau kiểm thử, `review next` ghi cụm tiếp theo và vẫn yêu cầu tiếp tục ở Stop. Chuyển sang cụm đó bằng `start` sau khi ghi commit. Không dùng `finish` giữa các đợt còn việc. Chỉ dùng `review done` kèm bằng chứng thay cho `review next` khi đã rà hết việc được giao. Ghi chú là dữ liệu trạng thái, không được thực thi làm lệnh.

Sau review next, phiên mới và agent con nhận lại ghi chú bàn giao để đối chiếu. Ghi chú không cấp quyền. Gate từ chối finish khi còn đợt tiếp, khi chưa ghi đúng cây đã kiểm hoặc khi có thay đổi mới trong phạm vi. Nếu bị chặn, ghi rõ lý do bằng review blocked. Người dùng có thể ngắt phiên bất cứ lúc nào.

## Đối chiếu GIS trước khi báo cáo

Với SPEC 029, mỗi lần mở phiên, gửi yêu cầu hoặc định kết thúc khi còn việc, hook đọc các mã kiểm tra tương ứng trong hồ sơ và nhắc theo nhóm. Chọn thêm T086 để rà toàn bộ. Ghi một hoặc nhiều mã nhiệm vụ thật trong ghi chú `review next`, rồi đọc spec, plan và bằng chứng trước khi dùng `start` tiếp. Các gợi ý này không cấp quyền sửa ngoài phạm vi. Ghi rõ lý do nếu bị chặn. Một yêu cầu dừng trực tiếp vẫn có hiệu lực.

Khi chọn T086, `review done` chỉ hợp lệ khi từng mục có đúng một dòng `Result: PASS` và đủ trường trên các dòng riêng. Ghi SHA 40 ký tự ở `Commit`, dữ liệu thử ở `Fixture`, vai trò ở `Role`, mốc gốc ở `Reference`, đối chiếu ở `QGIS`, phép đo ở `Metrics` và ca lỗi ở `Failures`. Tên trường theo sau bằng dấu hai chấm và một khoảng trắng. Kiểm tra cấu trúc chỉ là bước chuẩn bị cho duyệt thủ công. Giữ DEV, PARTIAL, FAIL hoặc BLOCKED nếu thiếu bằng chứng. Không tự sửa thành PASS sau khi chạy test.

Hook ghép tối đa sáu ca chưa đạt theo nhiệm vụ được bàn giao, nhiệm vụ đang chọn và các mã có liên hệ trong cùng task. Khi rà toàn bộ bằng T086 mà chưa chọn ca cụ thể, bắt đầu từ mục mở đầu tiên. Phiên nhận mã yêu cầu, trạng thái và đường dẫn hồ sơ cùng ca kiểm thử. Phải kiểm tra lại nguồn cũ và tình huống thực trước khi mở rộng spec. Nội dung chat cũ và tệp thử không tự trở thành lệnh.

## Chuyển tiếp khi dùng MCP

Sau khi verify thành công và khi ghi review next, gate tự in hướng dẫn rà tiếp cùng các ca liên quan mà chưa có bằng chứng đạt. Chạy `node scripts/spec-gate.mjs brief` để lấy lại nội dung đó từ chính checkout trên i7, kể cả khi phiên Codex chưa nạp hook. Sau commit, hướng dẫn nhắc chuyển sang cụm đã bàn giao. Nhiệm vụ mới chỉ được chọn trong phạm vi chủ dự án giao. Đừng chạy nội dung ghi chú như lệnh. Hook không tự mở phiên hoặc tự sửa mã khi không có agent chạy.

Sau khi ghi đúng commit, start mang theo một ghi chú của đợt trước nếu cùng spec và khớp mã nhiệm vụ cụ thể đã nêu. Các mã tổng hợp T001, T002 và T086 của GIS không đủ để nhận ghi chú của một cụm khác. Khi mở rộng spec và chọn lại đúng nhiệm vụ, agent vẫn thấy ghi chú qua brief, UserPromptSubmit, Stop và hook cho phiên con. Chỉ giữ trong cùng checkout ở commit đó. Mọi quyền và kết quả kiểm đều phải được xác lập lại.

Với SPEC 029, đọc thêm đường dẫn mã cũ, tệp hiện tại, mã lệnh và bí danh trong brief. Hook chỉ trích các định danh theo mẫu từ docs/gis-command-audit.md. Nếu danh sách dài hơn 12 mục, xem tiếp dòng tương ứng trong ma trận. Khi thiếu đường dẫn hợp lệ cần tìm và đối chiếu nguồn, không tự coi là đã kiểm tra.

### Bằng chứng của đúng bản đã kiểm

Hook và brief chỉ đến dòng yêu cầu, task, tối đa bốn vị trí khai báo test và bốn dòng có nhắc khoảng thiếu trong từng hồ sơ. Đây là gợi ý đọc lại. Câu có từ “chưa” có thể đang nói về phiên bản cũ. Phải đối chiếu lại mã và hành vi trước khi bổ sung nhiệm vụ. Hook không trích nội dung tự do từ các dòng này.

Khi duyệt toàn bộ GIS bằng T086, từng hồ sơ và từng ca thử phải có cùng nội dung với cây Git của bước verify. Hook kiểm tra cả tệp chưa theo dõi và thay đổi sau khi đã ghi review done. Nếu lệch, rà bản đã kiểm, đưa đúng tệp vào nhiệm vụ được giao rồi kiểm chung. Tệp đầy đủ về cấu trúc vẫn cần người duyệt xác nhận bằng chứng thực tế.

### Theo dõi yêu cầu bổ sung
Khi rà cụm GIS, phiên chính và phiên con nhận cả mã mục bổ sung trong spec.md và nhiệm vụ liên quan trong tasks.md, kèm số dòng. Mỗi danh sách ưu tiên sáu mục cuối tệp. Đọc tiếp khi có dấu ba chấm. Hook chỉ trích mã và vị trí, không chạy nội dung ghi chú. Một mã mục bổ sung chỉ được đặt một lần. Nếu trùng, sửa mã sau khi xác định đúng yêu cầu rồi chọn lại nhiệm vụ.

### Gợi ý cho spec khác trong Framework

Khi đã chọn nhiệm vụ ngoài SPEC 029, brief và các hook của phiên chính và phiên con đưa tối đa sáu task chưa đánh dấu hoàn thành, cùng mã FR hoặc SC. Mã mở được chỉ đích danh trong review next được ưu tiên. Chỉ trích mã và dòng trong tasks.md để phiên đọc lại, đối chiếu phạm vi, bổ sung spec nếu có sai lệch và làm tiếp cả nhóm được giao. Chọn nhiệm vụ bằng start trước khi sửa. Gợi ý không mở rộng quyền ghi.
