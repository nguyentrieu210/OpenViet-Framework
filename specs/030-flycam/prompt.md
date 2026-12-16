# Đề bài triển khai OpenViệt Flycam

Xây dựng một ứng dụng đo ảnh hàng không tiếng Việt cho người khảo sát và các đơn vị quản lý vườn. Người vận hành phải đi từ thẻ nhớ đến bản đồ trực tuyến mà không cần biết lệnh COLMAP, cấu trúc tệp GeoTIFF hay cách tính địa chỉ ô bản đồ. Giữ một giao diện dùng chung với OpenViệt và phát hành gói Windows x64 tải về, giải nén, mở được khi không có Internet.

## Một ca làm việc cần hỗ trợ
1. Nạp nhiều đợt ảnh từ các tuyến bay, xem ảnh lớn, thông số, tọa độ, ảnh trùng, ảnh lỗi và ảnh thiếu GPS. Phân biệt bản sao với hai lượt chụp ở cùng vị trí. Lưu dự án và mang sang máy khác.
2. Cho người dùng chọn chạy nhanh để kiểm tra ngoài đồng, chạy cân bằng, chạy chất lượng cao hoặc tự chỉnh theo máy. Thể hiện bộ nhớ, số luồng, phương pháp ghép cặp và sản phẩm đầu ra trước khi chạy. Không đặt trần số ảnh hoặc dung lượng dự án. Chia việc theo tài nguyên, phát hiện thiếu đĩa, giữ kết quả trung gian hợp lệ và tiếp tục khi có điều kiện.
3. Dùng COLMAP thật để phát hiện đặc trưng, tìm ảnh giao nhau, dựng camera, điểm liên kết và tối ưu phép chiếu. Hiển thị máy không đăng ký được. Phân biệt căn tương đối, định vị GPS sơ bộ và định vị bằng mốc. Cho đánh dấu GCP và điểm kiểm độc lập, xem phần dư và ngăn xuất bản sai.
4. Dựng chiều sâu đa ảnh, đám mây màu, bề mặt, địa hình ước tính, ảnh trực giao và mô hình có phủ ảnh. Cho phép chọn sản phẩm, xem 3D, đo trên bình đồ, đọc sai số và xuất dữ liệu để mở ở GIS khác. Giữ ô thiếu dữ liệu, độ phân giải và thông tin hệ tọa độ.
5. Cấu hình đích S3 tương thích gồm vùng, máy chủ, bucket, tiền tố và địa chỉ xem qua CDN hoặc web. Một nút biến ảnh trực giao hợp lệ thành tháp ô WebP và bản đồ web. Người dùng thấy đích, tiến độ, lỗi và đường dẫn thực tế. Không đưa ảnh gốc, mốc, khóa truy cập, dữ liệu nhạy cảm lên web. Không đổi chính sách kho. Lỗi giữa chừng phải giữ nguyên bản đang xem.
6. Trả về mã nguồn, đặc tả, hướng dẫn vận hành, bản Windows, mã kiểm tra toàn vẹn và bằng chứng thực thi. Kiểm chứng độc lập từng đầu ra, chạy lại toàn bộ sau sửa. Báo đúng mức đã thử, số ảnh và tài nguyên quan sát. Không suy diễn kiểm thử trên Linux thành nghiệm thu trên Windows hoặc bộ tổng hợp thành chứng nhận ngoài thực địa.

## Điều kiện thực hiện
Làm việc trong thư mục phát triển riêng trên ubuntu-sv-lts, i7-14700T qua vps1, kiểm tra tải và đĩa. Không dùng dữ liệu thật, không chạy trên PC chủ máy, không triển khai, không công khai mã hay tải dữ liệu lên kho thật. Dùng Spec Kit, tuân thủ AGENTS.md và luồng kiểm tra của dự án. Đối chiếu từng FR và SC của [SPEC 030](spec.md) với thao tác thực tế, ghi rõ sai lệch rồi sửa và chạy lại.

## Phản hồi Windows 16/12/2026
Sau khi bấm chạy, thông báo nội bộ yêu cầu ba JPEG khác nhau dù số tệp đủ. Cần làm rõ ngay lúc chọn ảnh. Dùng bố cục máy tính kiểu Metashape với cây dự án, vùng xem ảnh và mô hình, dải ảnh nhỏ. Hướng dẫn ba bước, giữ công cụ chuyên sâu và giấu tên bộ tính trong giao diện.

Windows phải làm việc trực tiếp với ảnh gốc, không nhân đôi thư viện khi tạo dự án. Đối chiếu toàn bộ giao diện, thao tác và tính năng Metashape Professional. Ghi rõ từng năng lực, điều kiện kiểm chứng và phần chưa đạt.

Ưu tiên giao diện theo ảnh chụp từ chủ máy với 176 ảnh đã nhận GPS. Quy trình trực quan 1 Chọn ảnh, 2 Căn ảnh, 3 Tạo DEM, 4 Tạo Ortho, 5 Xuất. Cùng thiết kế trên web và Windows. Duy trì lựa chọn chạy tự động. Kiểm tra khả năng đọc JPEG từ máy ảnh khi EXIF lỗi hoặc có nhiều khung.

16/12/2026 · Thêm tự chọn thiết bị, CPU, NVIDIA CUDA, GPU phổ thông qua OpenCL và kết hợp CPU + GPU cho bản Flycam Windows. Trình bày tên GPU, công đoạn tăng tốc, cách chuyển về CPU và kết quả thực tế. Giữ luồng năm bước và khả năng chạy không có card rời.

16/12/2026 · Dựng trực tiếp trong Framework, không cần tải bộ cài. Dùng WebAssembly cho khâu căn ảnh và tối ưu camera, giữ ảnh trong trình duyệt. Chỉ tải tài nguyên chương trình từ cùng nguồn. Bảo toàn bản Windows cho xử lý chuyên sâu.

16/12/2026 · Dựng điểm dày từ ảnh gốc trong trình duyệt, tạo DEM và Ortho từ dữ liệu chiều sâu, xuất bản tháp WebP lên S3 một nút sau khi cấu hình. Không yêu cầu tải ứng dụng Windows.

Ngày 16/12/2026. Khi đang dựng trên web, cho phép tắt máy, mở lại và tiếp tục từ công việc đã lưu. Không bắt người dùng dựng lại từ đầu. Không tải ảnh lên máy chủ.

Ngày 16/12/2026. Triển khai tăng tốc dựng dày bằng WebGPU Compute và WebAssembly SIMD đa luồng. Đo lại cùng ảnh và kiểm tra tự lưu, ghép và phát hành bản web.

Ngày 16/12/2026. Tách chất lượng từng bước trên web. Cho xem đám mây trước DEM, đổi riêng độ phân giải DEM hoặc Ortho mà không phải căn từ đầu.
