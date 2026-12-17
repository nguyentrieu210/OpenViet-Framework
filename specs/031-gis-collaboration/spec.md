# SPEC 031 — Cộng tác dữ liệu GIS trong Workbench

Nguồn yêu cầu: OpenVietGis SPEC 085 tại main a1466a6b, Part A §1 và Part B §06, §06A, §06B, §07, §07A, §09A. Máy chủ GIS Rust là chủ ngữ nghĩa, quyền và xung đột. Workbench chỉ hiển thị và gửi yêu cầu qua API GIS hiện có, không tự cấp quyền, không giữ hệ xung đột hay đồng bộ thứ hai. Giao diện GIS cũ của OpenVietGis đã gỡ ở PR #248, nên các luồng dưới đây chưa có consumer. SPEC 006, 027, 028 và 029 vẫn áp dụng.

Ngoài phạm vi: chạy Standalone native (chờ chủ dự án quyết ở OpenVietGis SPEC 085), quản trị tài khoản trong Rauthy, đổi luật quyền phía máy chủ.

## US1 (P1) Gộp tự động khi hai người sửa cùng lúc

- FR-001 Khi máy chủ công bố hồ sơ rebase trong `editing/capabilities`, gửi sửa thuộc tính và hình học theo hồ sơ đó và nhận kết quả có base đã tiến. Khi máy chủ báo xung đột hoặc thiếu lịch sử, giữ nguyên nháp và hiện lý do; không tự thử lại với mã thao tác mới. Máy chủ không công bố hồ sơ thì giữ hành vi 409 hiện tại.
- SC-001 Hai phiên trên API GIS và PostGIS tách biệt: sửa hai trường khác nhau của cùng đối tượng thì cả hai còn; sửa cùng trường thì bên sau nhận xung đột và nháp còn nguyên; máy chủ không bật hồ sơ thì nhận 409 như cũ.

## US2 (P1) Nhánh dữ liệu và duyệt

- FR-002 Người có quyền tạo nhánh từ phiên bản hiện hành của lớp, lưu nháp vào nhánh, so với gốc và đích, gửi duyệt cho người khác. Người được giao duyệt quyết định; tác giả không tự duyệt. Gộp, từ chối, đóng, mở lại, lưu trữ và chuyển người phụ trách đi qua API. Hiện xung đột có mã và các bản base, nhánh, đích trong phạm vi quyền. Duyệt cũ mất hiệu lực khi nháp hoặc đích đổi. Không ghi vào lớp chính trước khi máy chủ nhận gộp.
- SC-002 Hai tài khoản: A tạo nhánh, sửa, gửi B duyệt; A không tự duyệt được; gộp khi chưa duyệt bị từ chối và không ghi gì; đích tiến sau khi duyệt thì phải duyệt lại; gộp xong lớp chính có thay đổi và lịch sử trỏ về nhánh.

## US3 (P2) Khóa sửa và người đang làm việc

- FR-003 Khi bắt đầu sửa đối tượng, xin khóa có thời hạn, gia hạn khi còn sửa, nhả khi lưu hoặc hủy, gửi mã khóa khi ghi. Hiện người đang giữ khóa và những người đang mở dự án, chỉ trong phạm vi quyền. Khóa chỉ để phối hợp trực tuyến; mất mạng không làm mất nháp.
- SC-003 Hai phiên: phiên sau thấy khóa của phiên trước và bị từ chối ghi đối tượng đó; nhả khóa thì ghi được; ngắt mạng giữ nháp; danh sách hiện diện không có người ngoài dự án.

## US4 (P2) Vùng và phân công

- FR-004 Người có quyền quản lý tạo vùng (có lỗ, nhiều phần), sửa ranh, lưu trữ, khôi phục, xem lịch sử ranh, giao và thu hồi người phụ trách. Cấp quyền theo vùng là thao tác riêng, có xác nhận; giao việc không tự cấp quyền. Thành viên chỉ thấy việc được giao cho mình, không thấy ranh hay số liệu vùng khác.
- SC-004 Quản trị và thành viên: tạo vùng có lỗ, giao việc, thành viên chỉ thấy việc của mình; người ngoài tổ chức nhận 404; đổi ranh hiện trong lịch sử; lưu trữ vùng còn quyền đang cấp bị từ chối.

## US5 (P2) Phiên đăng nhập

- FR-005 Có lệnh "Đăng xuất mọi thiết bị" với bước xác nhận, gọi `auth/logout-all`. Màn đăng nhập GIS lấy nhà cung cấp và giới hạn từ `auth/providers` (ví dụ chỉ nhận tài khoản đã liên kết) và hiện đúng; không hiện nhà cung cấp chưa cấu hình.
- SC-005 Hai phiên cùng tài khoản: đăng xuất mọi thiết bị thì phiên kia nhận 401, tài khoản khác không bị ảnh hưởng; `existing_accounts_only` bật thì màn đăng nhập hiện thông báo.
