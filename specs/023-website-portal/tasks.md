# SPEC 023

- [x] T001 FR-002 FR-003 Thêm vào verify_publication (bộ nhớ và PostgreSQL): liên kết external_app đã xuất bản có roles chỉ hiện với thành viên có vai trò đó, liên kết không đặt roles hiện cho mọi thành viên; dashboard có widget trỏ báo cáo không tồn tại hoặc thuộc tenant khác bị từ chối khi lưu `crates/engine/tests/website_publication.rs` | check: bash scripts/verify-platform.sh 023
- [x] T002 FR-004 Thêm ca âm cho giới hạn bố cục: trang 101 khối (tính cả khối section lồng) bị từ chối, đúng 100 khối được lưu; section lồng ba cấp được lưu, cấp thứ tư bị từ chối; menu ba cấp bị từ chối `crates/engine/tests/cms_views_print.rs` | check: bash scripts/verify-platform.sh 023
- [x] T003 FR-001 Thêm ca đơn vị cho check_form_limit: 60 lượt trong một phút được nhận, lượt 61 trả 429 rate_limit_exceeded; biểu mẫu khác và tenant khác không bị ảnh hưởng `crates/server/src/website.rs` | check: bash scripts/verify-platform.sh 023
