# Tạo phân hệ nghiệm thu khảo sát bằng SDK

Mẫu khai báo ba DocType trong manifest chính thức của Framework.

- **Dự án khảo sát** giữ mã duy nhất trong tenant, tên dự án và mã đối chiếu GIS.
- **Phiếu nghiệm thu khảo sát** liên kết dự án bằng trường Link, tự sinh số phiếu và có bảng con bằng chứng.
- **Bằng chứng khảo sát** ghi loại và mã đối chiếu, ví dụ một số liệu đo hoặc một tài liệu hiện trường.

Người lập gửi phiếu kiểm tra. Người có vai trò duyệt có thể trả lại kèm nhận xét. Nghiệm thu yêu cầu kết quả hiện trường ở trạng thái sẵn sàng, số điểm kiểm tra dương và nhận xét. Workflow chặn người lập tự nghiệm thu, kể cả khi có vai trò quản trị. Các quyền hiện hành của Framework tiếp tục được kiểm tra khi ghi và đọc.

## Tạo và kiểm tra cấu hình

Dùng bản `ovf-cli` đi kèm Framework có hỗ trợ hai lệnh này.

~~~bash
ovf-cli app scaffold survey --id project_survey \
  --label 'Nghiệm thu khảo sát dự án' --modules-dir ./modules
ovf-cli app lint ./modules/project_survey
~~~

Kết quả gồm hai tệp.

| Tệp | Sử dụng |
| --- | --- |
| `modules/project_survey/app.json` | AppManifest chứa biểu mẫu, bảng con, liên kết và workflow. |
| `modules/project_survey/reports/survey-progress.json` | Định nghĩa báo cáo cho `PUT /api/reports`, với mã app đã đổi theo cấu hình. |

Lệnh tạo yêu cầu thư mục đích của app còn trống tên và dừng nếu thư mục đó đã tồn tại. Lệnh lint dùng AppRegistry chính thức để kiểm tra metadata và workflow, sau đó gọi bộ kiểm tra định nghĩa báo cáo của DocumentService với kho tạm trong bộ nhớ. Nó trả JSON khi hợp lệ và mã thoát khác 0 khi có lỗi. Mẫu độc lập; lệnh lint hiện chỉ kiểm tra một manifest tự chứa cùng các báo cáo dành cho app đó.

## Nạp và sử dụng mô-đun

1. Rà soát các tệp đã sinh và đặt `OVF_MODULES_DIR` thành thư mục cha chứa các app. Framework nạp manifest khi khởi động theo cơ chế AppRegistry.
2. Sau khi đăng nhập đúng tenant, tạo một dự án khảo sát rồi mở Phiếu nghiệm thu khảo sát trong Workbench. Chọn dự án, điền kết quả và thêm dòng bằng chứng.
3. Với vai trò cho phép lưu báo cáo, gửi nội dung `reports/survey-progress.json` đến `PUT /api/reports`. Đây là thao tác theo tenant. Báo cáo đã lưu xuất hiện trong danh sách báo cáo của người có quyền đọc dữ liệu của DocType.
4. Gửi phiếu kiểm tra và dùng một tài khoản duyệt riêng để nghiệm thu. Báo cáo tổng hợp số phiếu và tổng số điểm theo trạng thái luồng, áp dụng quyền của người chạy.

Mã dự án và mã điều phối GIS trên mẫu được nhập để đối chiếu. Tổng số điểm là số liệu nghiệp vụ của các phiếu. Luồng ingest sự kiện GIS → Framework → ERP và báo cáo chi phí từ sổ cái ERP dùng các dịch vụ riêng. Mẫu SDK có thể dùng để thiết kế biểu mẫu nội bộ trước khi nối các dịch vụ đó.

GitHub Actions tạo mẫu trên runner tạm, kiểm tra lỗi link/workflow/báo cáo và khởi động Framework với PostgreSQL. Kịch bản tạo hồ sơ, kiểm tra chặn tự duyệt và phiên bản cũ, nghiệm thu bằng tác nhân khác, chạy báo cáo JSON/CSV và xác nhận tenant thứ hai không thấy các hồ sơ hoặc số liệu của tenant đầu tiên. Workflow không phát hành gói hay triển khai dịch vụ.
