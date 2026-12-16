# Đơn hàng và kế toán trong ERP

## Chọn công ty và xem báo cáo nhóm

Trong **Kế toán & Sổ cái**, quản trị viên mở nút bánh răng **Quản lý công ty** để đặt tên cho mã sổ hiện có, thêm công ty hoặc chọn công ty mẹ. Mã cũ giữ nguyên. Khi có một sổ, ERP tự chọn sổ đó. Khi có nhiều sổ, bộ chọn hiển thị theo cây và ghi nhớ lựa chọn trong phiên của tab theo tổ chức và người dùng. Vai trò kế toán hiện áp dụng theo tổ chức.

Chọn công ty mẹ rồi vào **Báo cáo tài chính → Hợp nhất** để xem nhóm theo cơ cấu hiện tại. Mỗi công ty được tính một lần. Rà soát các mã tài khoản dùng chung trước khi tổng hợp. Hệ thống từ chối gộp một mã có loại tài khoản khác nhau. Chọn đúng đồng tiền cần xem. Chưa có quy đổi tự động.

Ấn **Điều chỉnh và loại trừ** để kiểm tra bảng làm việc. Quản trị viên nhập từng cặp Nợ và Có cùng số tiền và lý do. Lưu tạo phiên bản riêng cho công ty mẹ, kỳ báo cáo và loại tiền, giữ nguyên sổ từng công ty. Không tự chuyển điều chỉnh của kỳ trước hay của nhóm con. Khi danh sách thành viên nhóm thay đổi phải soát xét lại phạm vi và các bút toán.

Đây là báo cáo nội bộ rút gọn. Chưa xử lý lịch sử mua bán công ty, lợi thế thương mại, phân bổ lợi ích không kiểm soát hay toàn bộ biểu mẫu và thuyết minh theo [hướng dẫn của Bộ Tài chính](https://www.mof.gov.vn/tin-tuc-tai-chinh/tin-chinh-sach-tai-chinh/quy-dinh-moi-ve-phuong-phap-lap-va-trinh-bay-bao-cao-tai-chinh-hop-nhat).

## Thao tác chứng từ

Trong **Quản trị doanh nghiệp**, chọn phân hệ và danh sách ở thanh bên. Bấm một dòng hoặc nhấn Enter để mở chi tiết bên phải. Chọn dòng khác để thay nội dung trong cùng khung. Nút **+ Tạo mới** mở biểu mẫu riêng. Khi xem bút toán, kiểm tra các dòng Nợ và Có trong khung chi tiết trước khi chọn **Ghi sổ**. Khung chi tiết kế toán đóng khi tải lại trang. Chỉ bút toán đã lưu mới có trong nhật ký.

Mở **Mua hàng → Đơn mua hàng**, chọn đơn đã duyệt và bấm **Tạo phiếu nhập**. Giảm số lượng nếu nhận từng đợt. Sau khi lưu, gửi duyệt phiếu tại Kho. Dùng **Mở phiếu chờ** để tiếp tục phiếu hiện có. Từ phiếu nhập đã duyệt, **Tạo đơn bán** mang theo kho, hàng và số lượng. Nhập khách hàng, ngày giao và giá bán. Đơn bán đã duyệt có thao tác **Tạo phiếu xuất**.

Số đơn nằm ở trường `reference`. Màn hình tính theo phiếu người dùng có quyền đọc, tối đa 100 phiếu mỗi đơn. Nếu kết quả thiếu trang hoặc có dòng không khớp, ứng dụng dừng và yêu cầu đối chiếu. Chỉ phiếu đã duyệt thay đổi tồn. Khi tạo phiếu từ đơn, ứng dụng đọc lại đơn, số đã thực hiện và tồn trước khi gửi. Đây là kiểm tra trước lúc tạo nháp, chưa phải khóa tồn giữa các giao dịch. API phiếu thủ công vẫn độc lập. Đơn giá chuyển từ đơn không thay cho phép tính giá vốn.

## Tài khoản kế toán

Trong **Kế toán & Sổ cái → Chọn chế độ kế toán**, tra mã, chọn tiền tệ và các tài khoản cần thêm. Kiểm tra công ty, nhóm tài khoản và mã trước khi xác nhận. Danh mục cấp 1 có tên rút gọn dựa trên [Phụ lục II TT99](https://congbao.cdnchinhphu.vn/CongBaoCP/VanBan/2025/10/46529/59634-1-20251565-156699-2025-tt-btc.pdf#page=33) và [TT133](https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/113560/VanBanGoc_133_2016_TT_BTC%281%29.pdf). Chọn thêm TK 911 (kết chuyển) và TK 4212 (kết quả năm nay) cho cùng loại tiền. Máy chủ cần migration `10003_closing_account.sql`. Các mã 911 đã xếp sai nhóm phải được đối chiếu trước khi sử dụng. [TT58](https://www.mof.gov.vn/tin-tuc-tai-chinh/tin-chinh-sach-tai-chinh/quy-dinh-moi-ve-che-do-ke-toan-cho-doanh-nghiep-sieu-nho) và [TT152](https://vanban.chinhphu.vn/?classid=1&docid=216533&pageid=27160&typegroupid=6) có liên kết hướng dẫn riêng.

ERP lưu từng tài khoản theo tổ chức và mã công ty. Trình chọn mẫu không đăng ký chế độ pháp lý, tự chuyển số dư hay thay đổi báo cáo tài chính. Khi gặp lỗi giữa chừng, các mã đã tạo được giữ lại. Tải lại và chọn phần còn thiếu. Không ghi đè mã trùng. Mỗi mã chỉ mang một loại tiền trong cùng công ty.

Ô tiền phân nhóm hàng nghìn bằng dấu chấm. Dùng dấu phẩy để nhập phần lẻ. Khi dán, `1.234` được hiểu là một nghìn hai trăm ba mươi tư. Dữ liệu ghi sổ vẫn là chuỗi thập phân. Tên đơn vị kho có thể nhập riêng, không áp tỷ lệ quy đổi mặc định.

## Báo cáo tài chính và kết chuyển

Mở **Kế toán & Sổ cái → Báo cáo tài chính**, chọn kỳ và loại tiền. Phần kết quả kinh doanh loại trừ bút toán qua 911 và các bút toán đảo tương ứng. Bảng tình hình tài chính dùng số dư lũy kế đến ngày cuối kỳ. Đối chiếu từng tài khoản để xem số phát sinh và số dư cuối kỳ. Mẫu [TT99](https://congbao.cdnchinhphu.vn/CongBaoCP/VanBan/2025/10/46529/59652-1-20251577-157899-2025-tt-btc.pdf#page=44) và [TT133](https://vbpl.vn/FileData/TW/Lists/vbpq/Attachments/113560/VanBanGoc_133_2016_TT_BTC%281%29.pdf) dùng mã chỉ tiêu riêng. Đây là báo cáo nội bộ rút gọn. Chưa phân loại chi tiết công nợ, hoạt động bất động sản đầu tư, chi phí đi vay, thuế hoãn lại hoặc lãi trên cổ phiếu. Không dùng bản CSV để nộp thay bộ báo cáo theo quy định.

Bấm **Kết chuyển 911** để xem các cặp Nợ và Có. Chọn **Tạo nháp kết chuyển** để chuyển tới nhật ký. Kiểm tra lại các dòng và ghi sổ bằng tài khoản có quyền. Máy chủ đối chiếu số dư trước khi ghi. Nếu số liệu thay đổi, tải lại báo cáo và lập nháp mới. Sử dụng **Đảo bút toán** để sửa chứng từ đã ghi. Không có thao tác khóa kỳ tự động.

## Kiểm thử

Dùng Node 22 mới hoặc 24, Playwright và Chromium. Sau khi build `dist-erp`, đặt `ERP_REPO` vào thư mục nguồn ERP có `scripts/serve-web-local.mjs`, thêm thư mục chứa `ovf-erp-server` vào PATH. Chạy từ gốc Framework.

```sh
node --test packages/workbench/tests/erp-workflows.test.mjs
node e2e/node_modules/@playwright/test/cli.js test -c e2e/erp-orders.config.cjs
```

Kiểm thử khởi động ERP ở chế độ bộ nhớ, chỉ dùng localhost và kiểm tra loại lưu trữ trước khi tạo dữ liệu. Có thể đặt `ERP_WEB_DIST` trỏ đến bản ERP từ CI.
