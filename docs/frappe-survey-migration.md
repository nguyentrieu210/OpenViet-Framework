# Di chuyển mẫu hồ sơ khảo sát từ Frappe

Mẫu dùng một nhà cung cấp, một hồ sơ chi khảo sát, một dòng chi phí con và một tệp đối soát. Mỗi hồ sơ nguồn giữ mã `source_id` để đối chiếu sau di chuyển. Bài kiểm tra chạy trên tenant QA bằng bộ dữ liệu tổng hợp.

## Chuẩn bị dữ liệu

1. Xuất DocType, dòng nghiệp vụ, tệp và bản kê nguồn. Bản kê ghi mã nguồn, mã cha, số dòng, tiền tệ, số tiền và SHA-256 của tệp.
2. Giữ giá trị tiền thập phân ở dạng chuỗi, timestamp kèm offset và UTF-8 cho dữ liệu tiếng Việt. Ánh xạ khóa người dùng và vai trò trước khi chuyển dữ liệu.
3. Chuẩn bị thứ tự phụ thuộc. Mẫu tạo DocType danh mục và DocType con trước DocType chi phí. Chốt lại Link, trường bắt buộc và quy tắc số chứng từ.

## Chạy trên staging

1. Gửi JSON mỗi DocType tới `POST /api/import/frappe` để xem `warnings`, `conflicts` và metadata dự kiến. Xử lý xung đột trước khi gửi lại với `apply=true`.
2. Tạo bản ghi danh mục và lưu bảng đối chiếu từ ID Frappe đến UUID Framework. Dùng UUID đã đối chiếu cho trường Link. Chuyển dòng con thành mảng ở trường Table.
3. Gọi `POST /api/docs/custom/{doctype}/import/preview`. Đối chiếu cột, số dòng, quyền và số tiền. Sau khi duyệt, gọi `/import/apply` với cùng `batch_id`, dữ liệu và thứ tự. Khi thử lại một batch, giữ các giá trị này.
4. Tải tệp qua `POST /api/docs/custom/{doctype}/{id}/attachments`. Tải lại ở `/api/attachments/{id}/download` và đối chiếu SHA-256. Giữ tên nguồn, mã bản ghi và hash trong bản kê để đối soát khi chạy lại.
5. Đọc lại từng Link và bảng con. So số lượng, tiền thập phân, trạng thái và bản ghi Audit. Kiểm riêng quyền xem tệp với vai trò dùng thật trước khi bàn giao.

Bản ghi đích được tạo dưới danh tính người chạy và bắt đầu ở trạng thái nháp. Lịch sử cũ, ID người duyệt và chứng từ đã hạch toán cần đối chiếu với hồ sơ nguồn đã lưu. Mẫu này kiểm chứng đường di chuyển một bộ hồ sơ nhỏ. Chuyển workflow, bản ghi đã khóa, patches, fixtures, lịch sử cũ và tệp dung lượng lớn cần bộ ánh xạ và nghiệm thu riêng.

## Bằng chứng

Ca `e2e/frappe-survey-migration.spec.mjs` chạy trong GitHub Actions. Ca kiểm dry-run schema chưa ghi dữ liệu, thứ tự phụ thuộc, Link, bảng con, retry cùng batch, giá trị tiền và SHA-256 tệp tải lại. Script dùng API thật của phiên QA trên runner.
