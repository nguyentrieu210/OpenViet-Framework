# Nâng và khôi phục module đã ký theo tổ chức

## Điều kiện để dùng

Quản trị viên tổ chức có quyền `ManageSchema` trên `_system/apps` có thể chuyển một module Marketplace đang hoạt động sang bản mới nhất đã được nhà vận hành nạp. Hãy dùng CLI này khi muốn duyệt cả mốc đang chạy lẫn mốc đích. Các đường cài đặt hiện hữu vẫn hoạt động theo hợp đồng riêng của chúng.

| Kiểm tra trước khi chuyển | Khi không đạt |
| --- | --- |
| Chữ ký hợp lệ, cùng nhà phát hành, đủ chuỗi `previous_digest`, đích mới hơn | Giữ nguyên thư mục gói đang chạy. Sửa danh mục và kiểm tra lại. |
| Nguồn đang bật và trùng version lẫn SHA-256 trong danh mục | Đối chiếu trạng thái cài đặt và gói đã lưu. Dừng nếu không xác định được nguồn. |
| DocType, cây phụ thuộc trực tiếp của app và yêu cầu thuê bao giữa hai bản không đổi | Tách đợt di trú dữ liệu hoặc schema. Bước này không chạy migration. |
| Mọi phụ thuộc trực tiếp và gián tiếp hoạt động, đủ quyền thuê bao, quyền của gói hiện tại còn hiệu lực | Xử lý quyền và phụ thuộc trước khi lập lại kế hoạch. |
| Quản trị viên chấp nhận đúng danh sách capability đích | Không chuyển nếu thiếu, thừa hoặc sai thứ tự. |

ERP, GIS, CAD và 3D chạy dưới dạng dịch vụ độc lập. API này từ chối `openviet_erp`, `openviet_gis`, `openviet_cad` và `openviet_3d`. Xem [vận hành ứng dụng dịch vụ](service-apps.md). Tắt app chỉ chặn sử dụng. Việc khôi phục image, cơ sở dữ liệu, tệp hay sự kiện đã gửi ra ngoài cần quy trình riêng.

## Chuẩn bị trên staging

1. Ghi commit, digest image, mã tổ chức thử A và B, digest nguồn, phiên bản các phụ thuộc. Sao lưu dữ liệu và tệp liên quan. Giữ các gói đã ký cùng tệp tin cậy. Không đưa khóa, token hoặc bản sao dữ liệu khách hàng vào Git.
2. Kiểm tra số hồ sơ, nội dung mẫu, hash tệp, kết quả báo cáo và quyền trước khi chuyển. Dùng tổ chức thử B làm đối chứng. Ghi nhận trường hợp không dùng tệp hoặc báo cáo.
3. Nạp gói đích cùng chuỗi cũ vào thư mục thử. Chạy [kiểm tra danh mục](signed-marketplace.md#developer-and-operator-preflight) bằng đúng image trên GitHub hoặc staging. Cả nguồn và đích phải có `runtime_supported=true`. Đối chiếu danh mục của tất cả replica trước khi mở lưu lượng. Việc thay danh mục yêu cầu khởi động lại server.
4. Dùng Node 22 trên máy vận hành staging hoặc runner được cấp quyền. Đặt `OVF_ORIGIN` là origin HTTPS của API. HTTP chỉ dùng với loopback trong môi trường cô lập. Cấp `OVF_ADMIN_TOKEN` ngắn hạn của tổ chức A qua kho bí mật. CLI không nhận token từ nội dung file kế hoạch và từ chối chuyển hướng.

## Lập, duyệt và áp dụng

Ví dụ với module chỉ yêu cầu capability `metadata`. Dùng tên module thực và danh sách quyền đúng thứ tự đã duyệt.

```sh
umask 077
node scripts/marketplace-rollout.mjs plan qa_rollout_notes > plan-a.json
jq '.plan' plan-a.json
node scripts/marketplace-rollout.mjs apply plan-a.json --accept metadata > receipt-a.json
```

* `POST /api/marketplace/rollout/plan` nhận `{"app_id":"qa_rollout_notes","recover_from_digest":null}`. Server lấy tổ chức từ phiên đăng nhập. CLI bọc phản hồi vào `{origin, plan}`. Kiểm tra `tenant_id`, `publisher_id`, `release.installed_version`, `installed_digest`, `target_version`, `target_digest`, `verified_chain`, `dependencies`, `installation_revisions` và `required_capabilities`. Trạng thái sẵn sàng giả định sẽ có đủ quyền đích. Bước này không cấp quyền.
* `schema_changes`, `patches`, `fixtures` và `affected_documents` đều bằng 0 vì thao tác chỉ đổi bản cài và ghi kiểm toán. Các giá trị này không dự báo tác động của hook WASM lên lần ghi tài liệu sau.
* `POST /api/marketplace/rollout/apply` nhận `{"plan": <kế hoạch từ server>, "accept_capabilities":["metadata"]}`. Server dựng lại kế hoạch từ đầu. PostgreSQL khóa từng bản cài trong cùng tổ chức theo thứ tự ID, kiểm tra lại các hàng đã đọc và thuê bao cần thiết, rồi cập nhật một bản cài và thêm một bản ghi `security_audit` phạm vi `marketplace_rollout` cùng giao dịch. Dữ liệu nghiệp vụ, thời điểm cài ban đầu và các cài đặt ngoài digest, capability được giữ nguyên. Biên nhận gồm tổ chức, app, version, digest, người thực hiện và thời gian.
* Nếu mất phản hồi, đối chiếu `GET /api/marketplace/status` với kế hoạch và nhật ký kiểm toán bằng phiên có quyền. Chỉ trích xuất các trường cần thiết, không lưu toàn bộ cấu hình. Nếu đích đã hoạt động, kiểm tra dữ liệu rồi kết thúc. Gửi lại cùng kế hoạch đã áp dụng sẽ bị từ chối, không lặp cập nhật. Khi gặp xung đột, kiểm tra thay đổi ở nguồn, phụ thuộc, danh mục và quyền rồi tạo kế hoạch mới. Khi bị từ chối quyền, dừng và kiểm tra phiên.

## Khôi phục hành vi của bản đã xác nhận

Giả sử A vừa chuyển từ v1 sang v2, B còn ở v1. Kiểm tra nhật ký và xác định SHA-256 payload v1 đã chạy tốt. Nhà phát hành ký v3 từ đúng payload v1, chỉ thay `app.version` thành 3 và `previous_digest` thành digest v2. Giữ nguyên cả manifest plugin, mã WASM, capability và DocType. Nạp đủ ba gói và lặp lại kiểm tra danh mục.

```sh
good_digest="$(jq -er '.plan.release.installed_digest' plan-a.json)"
node scripts/marketplace-rollout.mjs plan qa_rollout_notes "$good_digest" > recover-a.json
jq '.plan' recover-a.json
node scripts/marketplace-rollout.mjs apply recover-a.json --accept metadata > recovery-receipt-a.json
```

Server yêu cầu digest tham chiếu thuộc bản cũ hơn nguồn trong chính chuỗi đã xác minh, rồi so sánh toàn bộ payload đã giải mã sau khi chuẩn hóa hai trường trên. Cần đối chiếu nhật ký để xác nhận đây là bản tốt đã dùng cho tổ chức. Kết quả đúng là A đang bật ở v3 với digest mới và nội dung tương đương v1, B vẫn ở v1. Rào chống hạ phiên bản vẫn có hiệu lực. Nếu cần hoàn tác dữ liệu do ứng dụng đã ghi sai, tạm dừng ghi và áp dụng quy trình phục hồi cơ sở dữ liệu, tệp và đối soát sự kiện riêng.

## Bằng chứng cần lưu

Ghi lại URL GitHub Actions, commit, image, kế hoạch và biên nhận đã lọc, kết quả trước và sau với cả hai tổ chức. Thử đọc, tạo mới, đọc chéo tổ chức, kiểm tra quyền, tài liệu đã tạo giữa hai lần nâng, tệp, báo cáo và tác vụ chưa đồng bộ. Không nghiệm thu khi chỉ có phản hồi HTTP thành công.

* `crates/engine/tests/marketplace_packages.rs` chạy cùng kịch bản trên bộ nhớ và PostgreSQL RLS. Có ca giả mạo kế hoạch, quyền không đủ, phụ thuộc đổi trạng thái, hai lần áp dụng đồng thời, gói khôi phục sai và kiểm tra nhật ký.
* `scripts/marketplace-rollout-uat.mjs` chạy trong job PostgreSQL 17 của GitHub Actions với ba lần khởi động server, hai tenant và ba tài liệu tổng hợp. Bài thử gọi CLI qua HTTP, kiểm tra digest, version và nhãn đang phục vụ qua `/api/apps`, rồi đọc lại dữ liệu qua API. Đây là phép thử trên runner. Nghiệm thu VPS, tệp, báo cáo và tích hợp bên ngoài phải có bằng chứng riêng.
