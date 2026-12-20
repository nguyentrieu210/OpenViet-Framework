# FLY-179–181 · Bề mặt chiếu độc lập
FR-1791 Giữ bề mặt chiếu Ortho của f67c04b, cả lúc xuất mới và chạy tiếp. Không dùng lại DSM xuất làm bề mặt chiếu. Giữ tương thích với phiên cũ.
FR-1792 Phục hồi các ô bị loại có điểm đo gốc và hỗ trợ không gian độc lập. Không thay ô đã có cao độ, không kéo rộng biên ngoài hay lan truyền giá trị nội suy. DTM không cao hơn DSM. Báo số ô phục hồi.
FR-1793 So sánh tệp Ortho, nhãn nguồn, độ phủ và mốc trên hai bộ bay. Tách số đo trước lọc khỏi độ phủ sau lấp.
SC-1791 Không giảm chất lượng ảnh, kiểm tra tệp theo SHA-256, thử tiếp tục phiên và xác minh không dùng DSM xuất khi tạo lại Ortho. Đo độ phủ DSM thật, không thu hẹp khung để đạt 85%.
