# SPEC 100 — Kiểm tra lớp kết quả
Trong Công cụ PostGIS → Trên máy → Chồng lớp, chọn hai lớp đã đồng bộ, giữ dấu chọn Giữ thuộc tính và chạy. Tải GeoJSON để kiểm tra hoặc nhập tên mới và bấm Lưu lớp mới vào PostGIS. Xác minh biên nhận, số đối tượng và mở lại bảng thuộc tính. Hai lớp nguồn phải giữ nguyên. Nếu bỏ chọn, GeoJSON chỉ có hình học và lớp mới có cột STT.

Cắt, trừ giữ A. Giao và phần giao của hợp có một bản ghi mỗi cặp. Hợp và khác biệt đối xứng giữ từng phần riêng với phía vắng mặt bằng null. Không cộng diện tích trực tiếp khi các vùng cùng lớp chồng nhau. a_fid, b_fid lưu mã gốc. Tên trùng thêm hậu tố số. Lớp PostGIS đơn hình WGS84 tách Multi và lặp thuộc tính. Giới hạn 100 trường kể cả mã nguồn, 64 MiB thuộc tính đầu vào và 64 MiB GeoJSON. Kiểu số thực chuyển sang decimal khi biểu diễn được, kiểu ngoài danh sách hỗ trợ chuyển thành văn bản. Không tự cắt giá trị quá dài.

Mỗi lô tối đa 1.000 dòng, khoảng 4 MB. Khi dừng, lớp có thể còn một phần. Dùng cùng tab, tài khoản, dự án, hai phiên bản nguồn, phép tính, tùy chọn và tên để tiếp tục. Không sửa lớp đích giữa chừng. Nếu mất phiên, kiểm tra lớp đã ghi trước khi tạo lại.

Chạy node scripts/verify-overlay-fields.mjs để kiểm tra bản dựng, các phép WASM, vùng có lỗ, trùng trường, giá trị rỗng, quyền, tải tệp, giao diện và API mô phỏng. Kịch bản 1.001 phần làm mất biên nhận lô thứ hai rồi thử lại và kiểm tra chỉ có hai lô. Không ghi dữ liệu thử vào dự án thật.
