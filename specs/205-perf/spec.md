# PERF-001 đến PERF-018 • Xử lý không gian trên trình duyệt

FR-001 PERF-001 Điều phối số luồng và bộ nhớ theo tác vụ, trả tài nguyên khi hủy hoặc lỗi.

FR-002 PERF-002 Chỉ sử dụng WASM đa luồng khi có cô lập, bộ nhớ chung và Worker. Giữ chế độ đơn luồng.

FR-003 PERF-003 Dùng Rayon trong worker, giới hạn theo thiết bị, không khóa giao diện.

FR-004 PERF-004 Kiểm tra SIMD128 trước khi tải, so kết quả với bản tuần tự.

FR-005 PERF-005 Dùng chung quy trình tạo pipeline và dọn buffer WebGPU, trả về CPU khi mất thiết bị.

FR-006 PERF-006 Đo thời gian, số luồng khởi tạo và đường thực thi, tách khỏi % tải thiết bị.

FR-007 PERF-007 Biến đổi vector song song theo lô, giữ float64 và thứ tự đỉnh.

FR-008 PERF-008 Song song hóa lập chỉ mục và clip độc lập, giữ thuộc tính và không cắt rời topology union.

FR-009 PERF-009 Mở rộng tính hướng dốc, bóng địa hình theo dải có biên chồng, kiểm soát RAM và NoData.

FR-010 PERF-010 CAD tính chuyển tọa độ hàng loạt bằng Rayon. Kiểm tra riêng khả năng chạy trong sandbox của trình soạn thảo.

FR-011 PERF-011 Giảm tính lại hình học CAD khi chọn đối tượng, giữ phạm vi đặt và hệ tọa độ. Đo lại dựng hình bản vẽ lớn.

FR-012 PERF-012 Rust xử lý hộp bao 3D, không giảm độ chính xác tọa độ.

FR-013 PERF-013 Dùng BVH cho các trang điểm, giữ thứ tự đọc và mức chi tiết khi đổi camera.

FR-014 PERF-014 WebGPU lọc khối ứng viên, xác nhận CPU tại biên và dự phòng khi lỗi.

FR-015 PERF-015 Chia ngân sách CPU GPU cho Flycam cùng các tab, giữ cấu hình thấp hơn của người dùng.

FR-016 PERF-016 Giảm sao chép sản phẩm Ortho, không làm mất khả năng tiếp tục và dữ liệu địa lý.

FR-017 PERF-017 Trao đổi hình học bằng typed array chuyển quyền sở hữu, giữ nguồn khi cần chạy dự phòng.

FR-018 PERF-018 Đo baseline và phiên bản mới cùng dữ liệu, kiểm tra kết quả trước tốc độ. Tách GPU phần mềm, thử có và không cô lập. Đối chiếu bộ 165 ảnh và bản vẽ lớn khi có dữ liệu hợp lệ.
