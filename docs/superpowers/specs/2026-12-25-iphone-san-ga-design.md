# Thiết kế: Sân ga trên iPhone và đồng bộ bài học

Ngày 25/12/2026 · Trạng thái: đã duyệt 25/12/2026 · Phạm vi: ứng dụng iPhone, API, một bảng dữ liệu mới, phần đồng bộ của web

Đi cùng [bản thiết kế web](2026-12-25-lo-trinh-san-ga-design.md). Quy tắc tiến độ (mục 5) và ngôn ngữ hình ảnh (mục 7) của bản đó áp dụng ở đây, trừ chỗ tài liệu này ghi khác. Các mục ghi *(đề xuất)* là tôi tự quyết, chủ dự án sửa được khi duyệt.

## 1. Vì sao làm

Web đã có lộ trình 110 bài, iPhone thì chưa. Mở iPhone vẫn không biết đang ở bài nào, hôm qua học gì và ngày mai học gì. Bài đang chọn và dấu "đã biết" chỉ nằm trong từng trình duyệt, nên mỗi máy phải đánh dấu lại từ đầu.

Hiện trạng trong mã nguồn:

- Khi tải học liệu, `ContentPack.swift` bỏ qua phần `course` của gói. Ứng dụng không có khái niệm "bài".
- `startQuick` chọn thẻ theo cấp và số phút, trộn cả thẻ chưa học.
- Lịch sử ôn in mã như `n5-vocab-1428280` thay cho từ.
- Lượt ôn đã đồng bộ hai chiều. Bài đang chọn, chỗ đang giữ và dấu "đã biết" thì chưa.

## 2. Mục tiêu

1. Mở ứng dụng, không cuộn và không bấm, thấy đang ở bài nào và hôm nay còn việc gì, kể cả khi mất mạng.
2. Nhảy sang bài bất kỳ trong tối đa 4 lần bấm. Không bài nào bị khóa.
3. Chọn bài hoặc đánh dấu "đã biết" ở một máy thì máy kia thấy sau lần đồng bộ kế tiếp.
4. Tải học liệu xong thì lộ trình, học thẻ, đánh dấu và kiểm tra nhanh đều chạy ngoại tuyến.
5. iPhone và web tính ra cùng bài đang học, cùng phần trăm và cùng số việc trong ngày từ cùng dữ liệu, khi web để giới hạn mục mới mặc định là 8.

**Không làm đợt này:** viết lại phần nghe, bài tập, đề luyện; Sổ tay trên iPhone; chế độ học và giới hạn mục mới của web; bố cục riêng cho iPad; tự báo có học liệu mới; đưa lên App Store.

**Coi là thất bại nếu:**

- Mất lượt ôn đang chờ gửi trên iPhone, hoặc làm sai lịch sử ôn trên máy chủ.
- Lỗi đồng bộ bài học làm dừng đồng bộ lượt ôn.
- Cập nhật ứng dụng xong phải có mạng mới ôn tiếp được.
- Trang đầu mới nhưng bấm vào phiên thẻ vẫn là giao diện xanh cũ.

## 3. Các cách đã cân nhắc

| Việc | Đã chọn | Đã bỏ |
|---|---|---|
| Giao diện | **Đổi khung chính, giữ phần lõi.** Dựng mới Sân ga, Lộ trình, trang bài và phiên thẻ. Nghe, bài tập, tài khoản chỉ đổi màu và chỗ đặt | Chỉ thêm và đổi màu: trang đầu vẫn là bảng số liệu. Dựng lại toàn bộ: viết lại phần đang chạy tốt. Nhúng trang web: mất học ngoại tuyến |
| Dấu "đã biết" và bài đang học | **Đồng bộ qua tài khoản** | Mỗi máy tự nhớ: phải đánh dấu lại và hai máy có thể báo hai bài khác nhau |

Hai lựa chọn này do chủ dự án chốt.

## 4. Khung ứng dụng

Bốn tab, thay cho Hôm nay, Học, Ôn tập, Cá nhân:

| Tab | Chứa |
|---|---|
| **Sân ga** | Bài đang học, ba ngày, tiến độ ba tuyến |
| **Lộ trình** | Ba tuyến, danh sách bài, chi tiết bài, bảng chữ |
| **Ôn tập** | Thẻ đến hạn, phiên 1/3/5 phút, mục cần chú ý, hoàn tác lượt mới nhất, lịch sử, Luyện thêm (nghe, playlist, bài tập, đề luyện), Tra cứu |
| **Tôi** | Tài khoản và đồng bộ, học liệu, chuỗi ngày, dự báo tải ôn, lời nhắc, cài đặt, nguồn học liệu |

- Cấp N5/N4/N3 đang chọn tay chuyển vào Luyện thêm và Tra cứu, chỉ lọc hai chỗ đó. Bài đang học không phụ thuộc vào nó.
- Mục tiêu ghi nhớ (phần trăm) chuyển từ Ôn tập sang Cài đặt trong Tôi.
- Liên kết từ thông báo và widget giữ nguyên địa chỉ. `htn://learn/today` mở Sân ga, `htn://review/...` mở Ôn tập.
- Mọi chức năng cũ vẫn tới được. Không bỏ chức năng nào ngoài khối "Bài tiếp theo" cũ, vì Sân ga thay nó.

### Sân ga

```
┌──────────────────────┐
│ mái ga · tàu · mèo    │
│ Bạn đang ở N5, bài 14 │
│ Nhờ vả                │
│ てください              │
│ ← Bài 13    Bài 15 →  │
│ [ Học tiếp bài 14 ]   │
│   Đổi bài khác        │
├──────────────────────┤
│ Giữ chỗ N5 bài 9  Quay lại │  ← chỉ khi có
├──────────────────────┤
│ Hôm nay         25/12 │  ← vuốt ngang,
│ ☑ Ôn thẻ      12/12   │    hôm qua bên trái,
│ ☐ Từ mới       0/7    │    ngày mai bên phải
│ ☐ Ngữ pháp     0/1    │
├──────────────────────┤
│ N5 ▬▬● 12%  N4  N3    │
└──────────────────────┘
```

- Ba ngày là ba tấm vé vuốt ngang, mở ra ở Hôm nay, hai mép hé vé bên cạnh để thấy là vuốt được. Có nút chuyển ngày cho người dùng VoiceOver. *(đề xuất)*
- Trên iPhone 11 Pro ở cỡ chữ mặc định, bảng ga, nút học và các dòng của vé Hôm nay phải nằm trọn trong màn hình đầu. Tranh co lại để nhường chỗ.
- Nội dung và cách đếm của ba vé giống web. Số mục mới mỗi ngày là 8: 7 từ hoặc kanji và 1 ngữ pháp, tính theo quy tắc trong `days.ts`. *(đề xuất: cố định 8, vì giới hạn của web chưa đồng bộ)*
- Bấm dòng việc thì mở đúng phiên đó. Bấm tên bài trước, sau thì mở chi tiết bài.
- Phiên thẻ đang dở hiện thành một dải "Đang làm dở, thẻ 3/8 · Làm tiếp".

Trạng thái khác:

| Khi | Bảng ga ghi | Nút chính |
|---|---|---|
| Chưa đăng nhập, chưa có học liệu | Đăng nhập để tải bài học | Đăng nhập |
| Đã đăng nhập, chưa có học liệu | Chưa có bài trên máy | Tải học liệu |
| Có học liệu cũ, chưa chia bài | Học liệu trên máy chưa chia bài. Thẻ cũ vẫn ôn được | Tải bản mới |
| Mất mạng mà cần tải | Như trên, kèm "Kết nối mạng để tải" | Ôn tập, nếu đã có học liệu |
| Đang tải | Đang tải, phần trăm | Dừng |
| Học hết 110 bài | Bạn đã đi hết ba tuyến | Ôn tập |

Nút tải ở đây làm đúng việc của nút tải trong Tôi, kể cả tùy chọn dữ liệu di động. Ứng dụng không tự tải.

### Lộ trình và chi tiết bài

- Trên cùng là ba tuyến để chọn, mỗi tuyến một con tàu và phần trăm. Dưới là danh sách ga dọc nối bằng đường ray, hợp với màn hẹp hơn lưới của web. *(đề xuất)*
- Mỗi ga có số bài, tên và trạng thái bằng chữ: "đã xong", "đang học, 40%", "đã học 10%", "chưa học". Mở tab thì cuộn tới bài đang học.
- N3 chia nhóm 10 bài. Bảng chữ đứng đầu tuyến N5, không tính phần trăm.
- Chi tiết bài có tiến độ, danh sách từ, kanji, ngữ pháp kèm dấu đã học, và các nút như web: **Học bài này**, **Kiểm tra nhanh 10 câu**, **Tôi đã biết bài này** (hỏi lại trước khi đánh dấu), **Bỏ đánh dấu đã biết**. Bấm một mục thì mở trang tra cứu có sẵn.

### Phiên thẻ

Giữ nguyên lật thẻ, bốn mức chấm, vuốt, đọc tiếng Nhật và việc lưu từng lượt ngay trên máy. Thay đổi:

| Loại phiên | Thẻ | Kết thúc |
|---|---|---|
| Ôn 1, 3, 5 phút | Thẻ đến hạn ở mọi cấp, cũ nhất trước, tối đa 5, 15, 25 thẻ | Hết thẻ hoặc hết giờ, như hiện nay |
| Học bài | Mục mới còn lại của hôm nay trong bài. Đã đủ thì lấy thêm một lượt mới | Hết thẻ, không tính giờ |
| Kiểm tra nhanh | 10 mục bất kỳ của bài | Hết thẻ, không tính giờ |

- Phiên ôn không còn trộn thẻ chưa học khi gói đã chia bài. Hết thẻ đến hạn thì mời học tiếp bài. Gói chưa chia bài thì chọn thẻ như cũ, theo cấp đã lưu trên máy.
- Kiểm tra nhanh đúng từ 8 trên 10 (hoặc 80% nếu bài ngắn hơn) thì hỏi có đánh dấu cả bài không. Không tự đánh dấu và không làm đổi bài đang học.
- Phiên dở được giữ qua lần mở sau như hiện nay. Mở lại đúng loại và đúng bài thì học tiếp. Mở phiên khác thì thay phiên dở, các lượt đã chấm vẫn còn. *(đề xuất)*
- Phiên lưu bởi bản cũ vẫn mở tiếp được sau khi cập nhật.

### Các màn còn lại

- **Cần chú ý** và **Lịch sử** hiện chữ Nhật và nghĩa thay cho mã. Mục không còn trong gói thì mới hiện mã. Trang lịch dự kiến dùng đúng bốn nhãn Quên, Khó, Được, Dễ.
- **Widget** có số thẻ cần ôn, chuỗi ngày và bài đang học, theo màu giấy. Chưa có dữ liệu thì giữ câu hỏi mẫu.
- **Mục tiêu ngày** và màn chúc mừng vẫn giữ, thay emoji và nền kính mờ bằng hình vẽ cùng bộ.

## 5. Đồng bộ bài học

**Đồng bộ hai thứ:** chỗ đang học (bài đã chọn và bài đang giữ chỗ, đi thành một cặp) và dấu "đã biết" của từng mục. Nhãn, bộ từ và giới hạn mục mới trên web vẫn chỉ nằm trên trình duyệt.

**Quy tắc bài đang học** ở bản web đổi một điểm: "bài đã chọn trên máy này" thành "bài đã chọn trong tài khoản". Chưa từng chọn thì mọi máy vẫn tự đoán từ lịch sử ôn.

**Khi hai máy lệch nhau:** thay đổi có giờ mới hơn thắng, xét riêng cho chỗ đang học và riêng cho từng mục. Giờ đi trước máy chủ quá 5 phút, cùng ngưỡng với lượt ôn, thì máy chủ lấy giờ của mình, để một máy sai đồng hồ không khóa được các máy khác. Bằng giờ thì giữ bản đã có trên máy chủ.

**Dấu đã có trong trình duyệt trước khi cập nhật** được gửi lên ở lần đồng bộ đầu với giờ cũ nhất. Chúng lấp chỗ trống nhưng không đè lên lựa chọn máy khác đã gửi. Bài do máy tự ghim khi kiểm tra nhanh cũng gửi với giờ cũ nhất, vì đó không phải lựa chọn của người học.

**Phía máy chủ** *(đề xuất)*:

- Một bảng riêng trong vùng riêng tư, khóa theo tài khoản và mục, chỉ giữ giá trị mới nhất. Chỉ chủ tài khoản đọc ghi được, qua một hàm duy nhất, theo khuôn của Sổ tay.
- Máy gửi thay đổi theo từng lô nhỏ và nhận những gì mới kể từ lần trước. Gửi lại cùng một lô không gây hại.
- Xóa tài khoản thì xóa theo. Chức năng xuất dữ liệu có thêm phần này.
- Không sửa bảng, hàm hay dữ liệu lượt ôn.

**Phía máy:**

- Thay đổi lưu trên máy trước rồi mới gửi. Mất mạng vẫn chọn bài và đánh dấu được.
- iPhone gửi và nhận cùng lúc với lượt ôn. Web gửi sau khi đổi, và nhận khi mở trang, khi có mạng lại hoặc khi quay lại tab.
- Đồng bộ bài học lỗi thì thử lại lần sau, không ảnh hưởng lượt ôn. API cũ chưa có đường này cũng được coi là lỗi tạm.
- Đăng xuất trên iPhone khi còn thay đổi chưa gửi thì giữ lại cho lần đăng nhập sau, giống lượt ôn.
- Khách không có học liệu nên không có gì để đồng bộ.

## 6. Bảng chia bài trên iPhone

- Lần tải mới giữ cả phần `course`, đã kiểm mã băm cùng gói. Bảng này nằm cạnh gói học liệu nên dùng được ngoại tuyến và đi theo khi khôi phục bản trước.
- Đọc bảng theo đúng quy tắc `readCourse` của web: mã lạ bị bỏ, bảng hỏng thì coi như chưa chia bài, không chặn việc ôn thẻ.
- iPhone có thể đã tải đúng bản học liệu này bằng ứng dụng cũ. Tải lại cùng bản phải bổ sung được bảng bài, không bị bỏ qua vì trùng bản. Không dựa vào mã băm của gói lưu trên máy để nhận ra cùng bản, vì iPhone tự đóng gói lại nên mã này có thể khác giữa hai lần tải.
- Khi còn phiên dở, ứng dụng vẫn chặn đổi gói như hiện nay và chỉ ra nút làm tiếp.

## 7. Hình ảnh

- Màu nền, chữ, tuyến và nút chính lấy đúng giá trị web cho nền sáng và nền tối (`apps/web/src/app.css`). Mỗi màn một nút vàng. Đỏ chỉ dành cho "bạn đang ở đây"; mức Quên khi chấm thẻ là ngoại lệ đang có trên web.
- Chữ dùng kiểu tròn có sẵn của iPhone thay cho M PLUS Rounded. Nó gần giống, đủ dấu tiếng Việt, phóng to theo cài đặt máy và không cần kèm tệp phông. *(đề xuất)*
- Tranh ga, ba con tàu, mèo và biểu tượng dùng lại nét SVG của web.
- Thanh tab giữ kiểu hệ thống của iOS, kể cả hiệu ứng kính trên iOS 26. Nội dung do ứng dụng vẽ thì không dùng kính mờ. *(đề xuất)*
- Tàu vào ga một lần khi mở hoặc đổi bài. Bật giảm chuyển động thì tranh đứng yên.
- **Mức tối thiểu:** tương phản 4,5:1, vùng bấm 44pt, VoiceOver đọc được trạng thái bằng chữ, cỡ chữ lớn nhất không che nút hay cắt nội dung.

## 8. Ràng buộc

- iOS 17 trở lên, SwiftUI, không thêm thư viện.
- Không đổi lịch FSRS, mã mục, giao thức lượt ôn hay mã nhận dạng ứng dụng. Dữ liệu mới trên iPhone là phần thêm tùy chọn: bản mới đọc được dữ liệu cũ, và cài lại bản cũ vẫn mở được.
- Tính ba ngày và tiến độ cho 4.820 mục chỉ chạy khi dữ liệu đổi, không chạy mỗi giây trong phiên thẻ.
- `htn-staging` là dữ liệu học thật. Mọi thử nghiệm chạy trên máy.
- Công cụ sao lưu chỉ chép các bảng có trong danh sách của nó. Phải thêm bảng mới vào danh sách. Công cụ vẫn phải sao lưu được máy chủ chưa có bảng này, vì bản sao lưu làm trước khi thêm bảng, và vẫn kiểm tra, khôi phục được các bản sao lưu cũ.
- Không thêm dòng đồng tác giả AI vào commit. Không đưa cấu hình riêng hay học liệu lên GitHub.

## 9. Kiểm thử

- **Quy tắc bài học:** cùng một bộ tình huống chạy cho cả bản TypeScript và bản Swift, để hai bên không lệch nhau. Gồm nhảy bài, giữ chỗ, bài xong, hết tuyến, hoàn tác, qua nửa đêm.
- **Đồng bộ:** hai máy đổi cùng mục, đồng hồ sai, gửi lại, mất mạng giữa chừng, tài khoản khác không đọc được, đăng xuất khi chưa gửi, API cũ.
- **Dữ liệu cũ trên iPhone:** kho lượt ôn, phiên dở và gói học liệu do bản hiện tại lưu đều mở được bằng bản mới.
- **Giao diện:** luồng Sân ga → N4 bài 26 → quay lại N5 bài 14 khi ngoại tuyến; học hết một phiên; kiểm tra nhanh rồi đánh dấu. Chụp màn ở cỡ iPhone 11 Pro, nền sáng, nền tối và cỡ chữ lớn nhất.
- Các bài kiểm thử giao diện đang bám tên tab cũ được cập nhật, giữ nguyên điều chúng kiểm.
- Chạy đủ `pnpm verify` trước khi xin đưa lên.

## 10. Thứ tự làm và đưa lên

1. Bảng, API và đồng bộ trên web.
2. Quy tắc bài học, bảng chia bài và đồng bộ trong phần lõi iPhone.
3. Màu, chữ, tranh và khung bốn tab.
4. Sân ga, Lộ trình, chi tiết bài, phiên thẻ.
5. Ôn tập, Tôi, widget.
6. Kiểm thử toàn bộ và một lượt soát cuối.

Sau đó xin phép chủ dự án **hai lần riêng**:

1. **Đưa máy chủ và web lên.** Sao lưu trước, rồi cơ sở dữ liệu, API, web theo thứ tự đó. Bảng mới chỉ là phần thêm, nên có thể đưa API và web về bản trước mà không cần gỡ bảng.
2. **Cài lên iPhone 11 Pro.** Trước khi cài, mở ứng dụng cũ, đồng bộ cho tới khi còn 0 lượt chờ. Cài đè, không xóa ứng dụng. Cài xong thì tải lại học liệu một lần.

## 11. Người làm tự quyết

Tên tệp và cách tách thành phần, tên bảng, hàm và đường API, cỡ lô, cách đưa tranh SVG vào iOS, nét chi tiết trong khung ở mục 7, câu chữ phụ.
