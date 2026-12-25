<p align="center">
  <img src="apps/web/public/logo.png" width="100" alt="">
</p>
<h1 align="center">Học Tiếng Nhật</h1>
<p align="center">Tự học tiếng Nhật từ N5 đến N3 trên web và iOS.</p>
<p align="center">
  <a href="https://htn-web-staging.pages.dev/">Mở ứng dụng web</a> ·
  <a href="#cài-đặt">Cài đặt</a> ·
  <a href="https://github.com/hquan187-soict/hoc-tieng-nhat/releases">GitHub Releases</a> ·
  <a href="docs/architecture.md">Kiến trúc</a>
</p>

Mỗi ngày, bạn có thể xem những thẻ sắp đến hạn, học thêm từ mới và luyện nghe từng câu. Khi chuyển từ máy tính sang iPhone, bạn có thể tiếp tục ôn tập với học liệu đã tải, kể cả khi mất mạng.

**Dùng thử trên web** bằng cách mở *Luyện đề* và chọn *Bắt đầu*. Chế độ khách lưu dữ liệu trong trình duyệt. Kho học liệu cá nhân và đồng bộ giữa các thiết bị cần tài khoản được cấp sẵn. Ứng dụng không mở đăng ký công khai.

![Trang chủ cho biết bạn đang ở bài nào, hôm qua, hôm nay và ngày mai học gì](docs/images/today.png)

## Tính năng

| Ôn tập bằng thẻ lật | Tra cứu từ vựng, kanji và ngữ pháp |
| --- | --- |
| [![Mặt sau của thẻ với cách đọc, nghĩa và bốn mức đánh giá](docs/images/cards.png)](docs/images/cards.png) | [![Tra cứu theo kana, romaji hoặc nghĩa tiếng Việt](docs/images/explore.png)](docs/images/explore.png) |
| Tự đánh giá mức độ ghi nhớ. FSRS-6 tính thời điểm ôn tiếp theo cho từng thẻ. | Tìm theo cách đọc hoặc nghĩa tiếng Việt, lọc theo loại kiến thức và cấp độ. |
| **Luyện nghe và chép chính tả** | **Luyện đề JLPT** |
| [![Trình phát theo câu với tốc độ tùy chỉnh và ô nhập chính tả](docs/images/listening.png)](docs/images/listening.png) | [![Giải thích cách đọc chữ 駅 sau khi trả lời](docs/images/jlpt.png)](docs/images/jlpt.png) |
| Phát lại từng câu, điều chỉnh tốc độ, đọc đuổi và đối chiếu lời thoại. | Xem giải thích ngay khi làm đề ngắn hoặc nhận kết quả sau khi hoàn thành một phần thi. |

Bạn cũng có thể ghi chú bằng Markdown, tạo thẻ từ ghi chú, nhập và xuất bộ thẻ Anki, xem lịch học và theo dõi kết quả theo thời gian. Các hình minh họa dùng dữ liệu mẫu.

## Học ngoại tuyến trên iOS

Ứng dụng lưu học liệu, âm thanh và lịch sử ôn trên thiết bị. Các lượt ôn chưa gửi vẫn được giữ sau khi đóng ứng dụng. Khi kết nối trở lại, máy gửi từng lượt kèm mã định danh để máy chủ có thể nhận ra các lần gửi lại.

Trang Sân ga cho biết bạn đang ở bài nào và hôm nay cần học gì. Trong Lộ trình, bạn chọn bài bất kỳ của N5, N4 hoặc N3, làm bài kiểm tra nhanh hoặc đánh dấu cả bài là đã biết. Bài đang học và các mục đã biết đồng bộ hai chiều với web.

<table>
  <tr>
    <td align="center"><img src="docs/images/ios-today.png" width="250" alt="Sân ga khi iPhone ngoại tuyến, đang ở N4 bài 26"><br>Sân ga</td>
    <td align="center"><img src="docs/images/ios-roadmap.png" width="250" alt="Lộ trình N4 theo từng bài"><br>Lộ trình</td>
    <td align="center"><img src="docs/images/ios-listening.png" width="250" alt="Bài luyện nghe trên iPhone"><br>Nghe và chép chính tả</td>
  </tr>
</table>

## Cài đặt

### Web

Cần Node.js theo [`.nvmrc`](.nvmrc) và pnpm 12.15.0. Nếu dùng NVM, chạy các lệnh sau từ thư mục gốc của repo.

```bash
nvm install
nvm use
pnpm install --frozen-lockfile
pnpm --filter @htn/web dev
```

Mở [localhost:5173](http://localhost:5173) để dùng chế độ khách.

### API và cơ sở dữ liệu

Mở Docker và chạy `pnpm exec supabase start` từ thư mục gốc. Đặt biến `SUPABASE_PUBLISHABLE_KEY` của Supabase **local** trong `apps/api/.dev.vars`. Tệp này được Git bỏ qua.

Mở terminal thứ hai, chạy `pnpm --filter @htn/api dev` và kiểm tra [trạng thái API](http://localhost:8787/health). Dùng cùng tên máy cho web và API, chẳng hạn `localhost`. Xem [quyền tài khoản và vận hành](docs/operations.md) khi cần thử đồng bộ.

### iOS và bản phát hành

Mở [HTN.xcodeproj](apps/ios/HTN.xcodeproj) trong Xcode, chọn scheme **HTN**, chọn **iPhone 17 Pro Simulator** và nhấn **Run**. Simulator dùng API ở `127.0.0.1:8787`. Để chạy trên iPhone thật, xem [cấu hình thiết bị](docs/operations.md#cấu-hình-riêng).

Nếu đã có gói `HTN-Simulator-arm64.zip` trên máy Mac Apple Silicon, giải nén rồi kéo `HTN.app` vào Simulator đang mở. Gói này chỉ chạy trên Simulator. Bản cài trên iPhone cần được ký riêng trong Xcode.

## Công nghệ và cấu trúc

| Thư mục | Vai trò |
| --- | --- |
| [apps/web](apps/web) | React, TypeScript, Vite và IndexedDB cho bản nháp cùng hàng đợi đồng bộ |
| [apps/ios](apps/ios) | SwiftUI, SQLite, WidgetKit và thư viện HTNCore |
| [apps/api](apps/api) | Hono trên Cloudflare Workers xử lý yêu cầu đăng nhập, học liệu và đồng bộ |
| [packages](packages) | Hợp đồng API, kiểm tra học liệu và thuật toán FSRS-6 |
| [supabase](supabase) | PostgreSQL, Auth, chính sách Row Level Security và kiểm thử SQL |
| [scripts/content](scripts/content/contract.md) | Công cụ nhập và kiểm tra học liệu theo cấp độ |

[Luồng đồng bộ và mô hình dữ liệu](docs/architecture.md) · [OpenAPI](docs/api-contract.yaml) · [Sao lưu và khôi phục](docs/operations.md)

## Kiểm thử

Chạy `pnpm test` cho web, API và các gói TypeScript. Để kiểm tra cả cơ sở dữ liệu tạm, trình duyệt và ứng dụng iOS, cần macOS, Docker, Xcode, iPhone 17 Pro Simulator và uv. Chuẩn bị Chromium và bộ tham chiếu Python trước lần chạy đầu tiên.

```bash
pnpm --filter @htn/web exec playwright install chromium
uv run --no-project --with fsrs==6.3.3 --with typing-extensions==4.16.0 python -c "import fsrs"
pnpm verify
```

## Nguồn học liệu và giấy phép

Mã nguồn của dự án được giữ bản quyền mặc định. Xem [ghi công và giấy phép thành phần bên thứ ba](THIRD_PARTY_NOTICES.md).

Kho mã kèm bài tập và âm thanh mẫu. Kho học liệu cá nhân N5–N3 được lưu riêng. Có thể chạy web ở chế độ khách và kiểm thử bằng dữ liệu mẫu ngay sau khi cài đặt. Điểm đề luyện chỉ dùng để tự đánh giá.
