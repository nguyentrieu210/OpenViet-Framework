# Đơn hàng và kế toán trong ERP

Mở **Mua hàng → Đơn mua hàng**, chọn đơn đã duyệt và bấm **Tạo phiếu nhập**. Giảm số lượng nếu nhận từng đợt. Sau khi lưu, gửi duyệt phiếu tại Kho. Dùng **Mở phiếu chờ** để tiếp tục phiếu hiện có. Từ phiếu nhập đã duyệt, **Tạo đơn bán** mang theo kho, hàng và số lượng. Nhập khách hàng, ngày giao và giá bán. Đơn bán đã duyệt có thao tác **Tạo phiếu xuất**.

Số đơn nằm ở trường `reference`. Màn hình tính theo phiếu người dùng có quyền đọc, tối đa 100 phiếu mỗi đơn. Nếu kết quả thiếu trang hoặc có dòng không khớp, ứng dụng dừng và yêu cầu đối chiếu. Chỉ phiếu đã duyệt thay đổi tồn. Khi tạo phiếu từ đơn, ứng dụng đọc lại đơn, số đã thực hiện và tồn trước khi gửi. Đây là kiểm tra trước lúc tạo nháp, chưa phải khóa tồn giữa các giao dịch. API phiếu thủ công vẫn độc lập. Đơn giá chuyển từ đơn không thay cho phép tính giá vốn.

## Tài khoản kế toán

Trong **Kế toán & Sổ cái → Chọn chế độ kế toán**, tra mã, chọn tiền tệ và các tài khoản cần thêm. Kiểm tra công ty, nhóm tài khoản và mã trước khi xác nhận. Danh mục cấp 1 có tên rút gọn dựa trên [Phụ lục II TT99](https://congbao.cdnchinhphu.vn/CongBaoCP/VanBan/2025/10/46529/59634-1-20251565-156699-2025-tt-btc.pdf#page=33) và [TT133](https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/113560/VanBanGoc_133_2016_TT_BTC%281%29.pdf). Tài khoản 911 chỉ để tra cứu vì máy chủ chưa có nhóm kết chuyển. [TT58](https://www.mof.gov.vn/tin-tuc-tai-chinh/tin-chinh-sach-tai-chinh/quy-dinh-moi-ve-che-do-ke-toan-cho-doanh-nghiep-sieu-nho) và [TT152](https://vanban.chinhphu.vn/?classid=1&docid=216533&pageid=27160&typegroupid=6) có liên kết hướng dẫn riêng.

ERP lưu từng tài khoản theo tổ chức và mã công ty. Trình chọn mẫu không đăng ký chế độ pháp lý, tự chuyển số dư hay thay đổi báo cáo tài chính. Khi gặp lỗi giữa chừng, các mã đã tạo được giữ lại. Tải lại và chọn phần còn thiếu. Không ghi đè mã trùng. Mỗi mã chỉ mang một loại tiền trong cùng công ty.

Ô tiền phân nhóm hàng nghìn bằng dấu chấm. Dùng dấu phẩy để nhập phần lẻ. Khi dán, `1.234` được hiểu là một nghìn hai trăm ba mươi tư. Dữ liệu ghi sổ vẫn là chuỗi thập phân. Tên đơn vị kho có thể nhập riêng, không áp tỷ lệ quy đổi mặc định.

## Kiểm thử

Dùng Node 22 mới hoặc 24, Playwright và Chromium. Sau khi build `dist-erp`, đặt `ERP_REPO` vào thư mục nguồn ERP có `scripts/serve-web-local.mjs`, thêm thư mục chứa `ovf-erp-server` vào PATH. Chạy từ gốc Framework.

```sh
node --test packages/workbench/tests/erp-workflows.test.mjs
node e2e/node_modules/@playwright/test/cli.js test -c e2e/erp-orders.config.cjs
```

Kiểm thử khởi động ERP ở chế độ bộ nhớ, chỉ dùng localhost và kiểm tra loại lưu trữ trước khi tạo dữ liệu. Có thể đặt `ERP_WEB_DIST` trỏ đến bản ERP từ CI.
