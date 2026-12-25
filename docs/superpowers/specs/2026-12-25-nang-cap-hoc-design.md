# Nâng cấp cách học: phiên âm giảm dần, bốn phần, mini test

Ngày 25/12/2026. Chủ dự án đã duyệt bốn đợt, bản phác bấm được và ba quyết định ở cuối mục 2.

## 1. Vì sao

Người học hiện mở một bài là thấy một danh sách trộn từ, kanji và ngữ pháp. Phiên âm lúc nào cũng hiện giống nhau, loa bấm lần đầu bị chậm, học xong bài không có gì cho biết mình đã nắm chưa. Lần nâng cấp này làm bốn việc: phiên âm rút dần theo cấp, mỗi bài chia bốn phần có tiến độ riêng, mỗi bài kết thúc bằng một bài kiểm tra ngắn có dấu ga, và dọn các chỗ lệch trên giao diện.

**Không làm:** đổi lịch FSRS, đổi mã mục, thêm bảng hay đường API, thêm thư viện, thêm nội dung trả phí hay hình có bản quyền.

## 2. Điều đã chốt

- Phiên âm mặc định "Theo cấp": N5 hiện cho mọi kanji và lấy kana làm chữ chính, kanji nhỏ bên cạnh khi từ có kanji ngoài cấp; N4 ẩn trên kanji N5; N3 ẩn trên kanji N5 và N4. Người học đổi được sang "Luôn hiện" hoặc "Ẩn" ở trang bài học và phần cài đặt.
- Câu hỏi cách đọc không bao giờ hiện phiên âm trước khi trả lời.
- Bốn phần Từ vựng, Kanji, Ngữ pháp, Nghe học theo thứ tự nào cũng được. "Học tiếp" để ứng dụng chọn: 8 mục là 5 từ, 2 kanji, 1 ngữ pháp.
- Mini test 10 câu trộn dạng, đúng 8 câu ở lần đầu thì được dấu ga. Sai thì giải thích và cho làm lại ngay, điểm vẫn tính theo lần đầu.
- **Dấu ga** nằm cùng chỗ với "đã biết", chỉ lưu có hay không và ngày. Làm lại kém hơn không mất dấu.
- **Mini test không đổi lịch ôn.** Màn kết thúc có nút "Ôn các từ vừa sai" mở phiên thẻ tự chấm bình thường.
- **Nghe không tính vào phần trăm** của bài, có dấu "đã nghe" riêng.
- Tranh dùng OpenMoji, giấy phép CC BY-SA 4.0, ghi công trong ứng dụng và `THIRD_PARTY_NOTICES.md`.

## 3. Các cách đã cân nhắc

**Sinh câu mini test ở đâu**

| Cách | Được | Mất |
|---|---|---|
| Sinh khi dựng học liệu, web và iPhone chỉ hiển thị (**chọn**) | Một bộ luật, kiểm được từng câu trước khi phát, hai máy giống nhau | Manifest to thêm khoảng 300 KB |
| Mỗi máy tự sinh từ danh sách từ | Không đổi gói | Viết luật hai lần, đáp án nhiễu dở không ai thấy trước |
| Chỉ dùng câu hỏi sẵn có | Không phải viết gì | Toàn chọn một trong hai, ngữ pháp không kiểm được trợ từ |

**Lưu dấu ga ở đâu**

| Cách | Được | Mất |
|---|---|---|
| Khóa `known:ga-<bài>` trong `course_choice` (**chọn**) | Không đổi máy chủ, bản iPhone đang cài vẫn đồng bộ | Tên khóa hơi gượng |
| Loại khóa mới `stamp:` | Tên đẹp | Phải đổi cơ sở dữ liệu; bản iPhone cũ báo lỗi khi gặp khóa lạ |

**Dữ liệu mới để ở đâu:** trong `course` của manifest. Thêm trường vào mục hoặc câu hỏi trong gói sẽ bị web, Worker và cơ sở dữ liệu từ chối.

## 4. Dữ liệu

`manifest.course` có thêm các phần tùy chọn. Thiếu phần nào thì giao diện ẩn phần đó, nên gói cũ vẫn chạy.

```ts
type Slot =                                            // một câu hỏi
  | { k: 'words' | 'pictures'; ids: string[] }         // nối: 5 từ hoặc 4 hình
  | { k: 'reading'; id: string; o: string[] }          // o[0] đúng
  | { k: 'blank'; id: string; o: string[] }            // id ngữ pháp, o là 3 đáp án sai
  | { k: 'type' | 'listen' | 'order'; id: string }
type Course = {
  lessons: { …; listening?: string[]; test?: Slot[][] }[]  // mỗi ô có vài câu thay nhau
  ruby?: Record<string, string>      // ngữ pháp: "私[わたし]|{は}|ミナ|です。", nghe: "câu hỏi|lựa chọn|…"
  pictures?: Record<string, string>  // mã mục → mã OpenMoji
}
```

- Chữ có phiên âm viết dạng `漢字[かな]`. Hai nền tảng dùng chung một bộ đọc dạng này và một hàm canh kana với kanji cho từ vựng.
- Trong câu ngữ pháp, `|` là chỗ cắt cho câu xếp, `{}` là đáp án của chỗ trống.
- Khóa cài đặt `htn-ruby`: `level`, `all`, `none`. Thay cho `htn-listen-ruby`.
- "Đã nghe" là `known:<mã bài nghe>`, đặt khi trả lời đúng câu nghe.

## 5. Quy tắc cho cả hai nền tảng

Web viết bằng TypeScript, iPhone viết bằng Swift, cùng chạy qua `packages/content/fixtures/course-cases.json`.

- **Phiên âm:** mỗi cụm kanji hiện phiên âm nếu có ít nhất một kanji không nằm trong các cấp thấp hơn cấp của mục.
- **Chia mục mới:** ngữ pháp giữ 1 chỗ khi còn, kanji giữ 1/4 số mục, còn lại là từ. Phần nào hết thì phần khác bù.
- **Bảng ôn:** thẻ đến hạn theo phần, từ hay quên (sai nhiều nhất trong 14 ngày), số thẻ bảy ngày tới, lịch sử theo ngày.
- **Mini test:** mỗi ô lấy ngẫu nhiên một câu, các ô không trùng câu. Làm dở thoát ra thì mất, không lưu.
- **Gõ đáp án:** nhận hiragana, katakana và romaji.

## 6. Âm thanh

Chuẩn bị loa ngay khi thẻ hiện: web nạp giọng trước và chỉ hủy câu đang đọc khi thật sự có, iPhone bật phiên âm thanh và giữ giọng sẵn. Đo độ trễ trước và sau.

## 7. Giao diện

Theo bản phác đã duyệt và phong cách Sân ga hiện có: nền giấy, ba màu tuyến, mỗi màn một nút vàng, không emoji trong chữ giao diện, tương phản 4,5:1, vùng bấm 44px, không tràn ở 360px, tôn trọng giảm chuyển động. Tranh OpenMoji nằm trên ô màu giấy ở cả nền tối.

Sửa kèm: nút sáng tối ở đầu trang web và đầu tab Tôi trên iPhone; bộ lọc Tra cứu thành hàng nút; thẻ Tra cứu có cách đọc, bỏ ô chọn; Kỹ năng mở đúng cấp đang học; đầu trang web trên điện thoại một hàng; bỏ chữ kỹ thuật như số bản và số câu.

## 8. Ràng buộc

- Gói học liệu cũ và bản iPhone đang cài phải chạy tiếp. Phiên học dở vẫn làm tiếp được.
- `content-v2` trên iPhone đọc tối đa 2.000.000 byte; manifest mới giữ dưới 1.000.000 byte.
- Kho mã công khai: không đưa từ vựng, câu ngữ pháp hay bảng chia bài lên git.
- Không đổi máy chủ khi chưa được duyệt và sao lưu.

## 9. Phần người làm tự quyết

Thứ tự câu trong mini test, cách tạo đáp án nhiễu, thứ tự từ trong bài (từ dễ và thông dụng trước), hình nào gắn với từ nào.
