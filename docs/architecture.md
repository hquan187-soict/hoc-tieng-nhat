# Kiến trúc ứng dụng

```mermaid
flowchart LR
    W["Web · React"] <--> I[(IndexedDB)]
    M["iOS · SwiftUI"] <--> L[(SQLite)]
    W <-->|HTTPS| A["API · Hono trên Cloudflare Workers"]
    M <-->|HTTPS| A
    A --> S["Supabase Auth"]
    A <--> P[("PostgreSQL · RLS")]
```

Web phục vụ phiên học trực tuyến, soạn ghi chú và quản lý học liệu. iOS tải gói học liệu xuống máy để người học tiếp tục ôn khi không có mạng. Hai ứng dụng dùng chung [hợp đồng đồng bộ](api-contract.yaml).

## Một lượt ôn đi qua hệ thống thế nào?

1. Khi người học chấm thẻ, ứng dụng ghi sự kiện có ID riêng vào kho cục bộ. Lịch ôn trên màn hình được tính lại từ các sự kiện đã biết.
2. Khi có kết nối, ứng dụng gửi các sự kiện đang chờ. Máy chủ xác minh phiên và kiểm tra quyền của tài khoản. PostgreSQL ghi sự kiện và nhật ký trong giao dịch. Nếu phản hồi bị mất, gửi lại cùng sự kiện không làm tăng số lượt ôn.
3. Thiết bị gỡ các lượt đã được xác nhận khỏi hàng đợi và tải những thay đổi kể từ vị trí đồng bộ trước đó. Các thao tác hoàn tác hoặc vô hiệu hóa được tính đến khi dựng lại lịch.
4. Bản [TypeScript](../packages/fsrs) và [Swift](../apps/ios/Packages/HTNCore) chạy cùng [bộ dữ liệu đối chiếu](../packages/fsrs/fixtures/golden-vectors.json) để kiểm tra kết quả FSRS-6.

## Dữ liệu

| Nhóm | Bảng chính | Mục đích |
| --- | --- | --- |
| Học liệu | `knowledge_item`, `sense_revision`, `memory_unit` | Tách kiến thức, phiên bản diễn giải và đơn vị cần ghi nhớ |
| Phát hành | `content_v2_release`, `content_v2_blob`, `content_v2_state` | Liên kết phiên bản học liệu, tệp đính kèm và bản đang dùng |
| Đồng bộ | `sync_device`, `review_event`, `review_journal` | Theo dõi thiết bị, lượt ôn và thứ tự thay đổi |
| Lịch ôn | `scheduler_config`, `review_invalidation` | Lưu tùy chọn và đánh dấu lượt ôn không còn hiệu lực |
| Phân quyền | `account_access` | Tách quyền học và quản trị |

Xem [migrations](../supabase/migrations) để biết ràng buộc dữ liệu và [kiểm thử SQL](../supabase/tests) để xem các trường hợp truy cập chéo tài khoản.
