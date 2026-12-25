# Vận hành

## Tài khoản trên máy phát triển

Khởi động Supabase local theo [hướng dẫn cài đặt](../README.md#cài-đặt). Dùng Auth trong Supabase Studio **local** để tạo người dùng thử đã xác nhận. Trong SQL Editor của cùng môi trường, thay chuỗi giữ chỗ bằng UUID của người dùng thử mới tạo.

```sql
insert into htn_private.account_access (user_id, is_owner, is_admin)
values ('<UUID của người học thử>', true, false);
```

Chỉ một tài khoản được giữ quyền sở hữu học liệu. Nếu cần thử quản trị, tạo tài khoản khác với `is_owner = false`, `is_admin = true` và thiết lập xác thực hai bước trong mục Quản trị. Không dùng tài khoản hoặc dữ liệu cá nhân để thử nghiệm.

## Cấu hình riêng

- Web và API mặc định chạy ở localhost. Máy thật dùng `apps/ios/Local.xcconfig` với hai dòng `DEVELOPMENT_TEAM = YOUR_TEAM` và `HTN_API_HOST = api.example.org`. Thay bằng team của bạn và tên máy chủ HTTPS, không kèm giao thức hoặc đường dẫn. Không đặt khóa bí mật trong app.
- Cấu hình triển khai riêng đặt tại `scripts/staging.local.sh`. Tệp do chủ dự án quản lý, khai báo `staging_ref`, `CLOUDFLARE_ACCOUNT_ID` và `VITE_API_ORIGIN` (origin HTTPS của Worker). Chỉ dùng cấu hình tin cậy. Script đối chiếu với `HTN_STAGING_AUTH_ISSUER` trước khi cập nhật. Giá trị có tiền tố VITE sẽ công khai trong bản web.
- Hai tệp trên được Git bỏ qua. Môi trường thật và khóa bí mật không cần thiết cho kiểm thử local.

## Cập nhật học liệu

Bản clone sạch dùng dữ liệu mẫu để kiểm thử CMS. Bộ kiểm thử đầy đủ với kho riêng chạy khi có thư mục `content/` tại gốc dự án. Khôi phục cả ba cấp `n5`, `n4`, `n3` cùng âm thanh từ bản sao cá nhân trước khi chạy kiểm thử này. Xem [định dạng nhập](../scripts/content/contract.md) và [phạm vi sử dụng](../THIRD_PARTY_NOTICES.md). Không thêm thư mục này vào Git. Hai tài liệu kiểm nguồn riêng ở `scripts/fixtures/n5-review.md` và `docs/n5-sources.md` cũng được giữ ngoài Git.


Giữ nguyên ID của kiến thức đã có và tăng phiên bản khi sửa. Chạy `pnpm content:test`, `pnpm content:stats` rồi `python3 -B scripts/release_local.py --export V`, thay V bằng số phiên bản mới. Kiểm tra nguồn và quyền sử dụng trước khi phân phối.

Bảng 110 bài nằm ở `content/course.json`, tạo từ `content/course-seed.json` (tên bài, ngữ pháp từng bài, chủ đề của từng từ, `pin` để ép một từ vào bài). Sau khi thêm hoặc bớt mục:

```sh
mkdir -p build/minna
curl -fsSL https://raw.githubusercontent.com/vitto4/MinnaNoDS/19ceb018cabd5487c41a70aae4271eb7e362e554/minna-no-ds.yaml -o build/minna/minna-no-ds.yaml
python3 -B scripts/content/course.py --book build/minna/minna-no-ds.yaml
python3 -B scripts/content/lesson_tests.py --dictionary JMdict_e.gz --emoji openmoji.json
python3 -B scripts/content/course.py --show 14
```

`lesson_tests.py` xếp từ dễ lên trước, rồi thêm phiên âm, tranh, bài nghe và mini test vào `course.json`. Nó đọc bốn bảng viết tay `content/course-first.txt`, `course-grammar.txt`, `course-listening.txt`, `course-pictures.txt` và dừng nếu một câu không khớp học liệu. `JMdict_e.gz` lấy từ EDRDG, `openmoji.json` lấy từ [OpenMoji](https://github.com/hfg-gmuend/openmoji/blob/master/data/openmoji.json). Tranh mới phải có tệp SVG cùng mã trong `apps/web/public/hinh/`, sau đó chạy `node scripts/ios_art.mjs` cho iPhone.

Lệnh đầu cũng in các từ chỉ khớp cách đọc để rà. Bộ từ ngoài chỉ dùng để lấy số bài, không đưa vào Git hay gói phát hành. Lệnh xuất dừng nếu bảng thiếu mục, trùng mục hoặc có bài ngoài khoảng 20–50 từ.

Trên web, mở **Quản trị → Duyệt học liệu**. Nạp `build/release-vV.json`, kiểm tra số mục, âm thanh và đề luyện trước khi duyệt và kích hoạt. Nếu một câu đã chấm bị sai, dùng mã phiên bản câu để vô hiệu hóa các lượt liên quan rồi đồng bộ lại trên cả hai thiết bị.

## Sao lưu và kiểm tra khôi phục

Đồng bộ các thiết bị trước khi sao lưu hằng tuần và trước mỗi lần nâng cấp. Cấu hình dịch vụ PostgreSQL riêng trong `~/.pg_service.conf`, bật SSL và đặt thông tin xác thực ngoài repo. Cần Docker, công cụ PostgreSQL và GnuPG.

```bash
export BACKUP_DIR="/Volumes/Backup/HTN"
BACKUP_SERVICE=htn pnpm backup
pnpm restore:check "<đường dẫn tới tệp .gpg>"
```

Bản sao gồm lịch sử ôn, bài đang học và các mục đã đánh dấu là đã biết. Bản sao tạo trước khi có phần bài học vẫn khôi phục được.

Giữ ít nhất hai bản sao đã kiểm tra trên ổ riêng. Lệnh kiểm tra khôi phục dùng cơ sở dữ liệu tạm. Không chạy reset, seed hoặc khôi phục đè lên cơ sở dữ liệu đang dùng.

## Cập nhật ứng dụng

Chạy `pnpm verify` trước khi phát hành. Tên môi trường `staging` trong cấu hình triển khai trỏ tới hệ thống đang lưu dữ liệu cá nhân. Kiểm tra đích triển khai và sao lưu trước khi thay đổi. Sau khi cập nhật, kiểm tra đăng nhập, đồng bộ và phát âm thanh.

Khi cài lại qua Xcode, giữ nguyên bundle ID, chọn cùng nhóm ký cho HTN và widget rồi chạy cấu hình Release trên thiết bị. Làm theo thứ tự:

1. Đưa cơ sở dữ liệu và API lên trước ứng dụng iPhone.
2. Mở ứng dụng cũ, đồng bộ cho đến khi tab **Tôi** ghi "0 lượt chờ đồng bộ".
3. Cài đè lên ứng dụng hiện có. Không xóa ứng dụng, vì việc đó xóa cả dữ liệu chưa đồng bộ.
4. Mở **Tôi** và tải lại học liệu một lần để có bảng chia bài.
