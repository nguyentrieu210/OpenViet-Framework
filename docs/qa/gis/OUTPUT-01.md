# OUTPUT-01 · GIS desktop

Result: DEV

Trang theo phiên bản, khung độc lập và khổ dọc. Từng mẫu lưu riêng. PostGIS dev đã tạo, cập nhật, đọc lại phiên bản 2 và từ chối ghi từ phiên bản 1 với HTTP 409. Chưa chứng nhận cả bộ nhiều trang sau F5.

Đối chiếu 0c49d376 và hợp đồng 277af6fb. Ca tại e2e/parity/OUTPUT-01.mjs dùng dữ liệu tổng hợp trong vùng dev trên i7. Cần đối chiếu riêng với QGIS trước khi nghiệm thu.

Đợt proc-output trên f54fefb: ca lưu hai trang, trang A ngang có hai khung bản đồ, trang B dọc một khung, F5 rồi mở lại cả hai từ danh sách trang đã lưu. Mỗi trang giữ tên, khổ 297 × 210 hoặc 210 × 297 mm và số khung. Máy chủ giả, chưa thử xung đột phiên bản trên API thật.
