# Thiết kế: lộ trình theo bài và giao diện Sân ga

Ngày 25/12/2026 · Trạng thái: đã duyệt 25/12/2026 · Phạm vi: bản web

Bản phác bấm được: https://claude.ai/artifact/6FNsp9kVDsunrRRZEVDxKV (riêng tư). Mã nguồn bản phác: [2026-12-25-san-ga-phac.html](2026-12-25-san-ga-phac.html)

## 1. Vì sao làm

Người học dùng app một thời gian mà không biết lộ trình của mình là gì, đang ở đâu, hôm qua học gì, hôm nay học gì, ngày mai học gì và đã được bao nhiêu phần trăm. Kho học liệu đã ổn. Phần điều phối và tự chọn bài thì chưa. Giao diện cũng cần đáng yêu, có tranh vẽ như Tooich và Daily Lexis, nhưng không "nhựa" và không giống đồ AI làm.

Nguyên nhân trong mã nguồn:

- **Không có khái niệm "bài".** Lộ trình là danh sách phẳng xếp theo mã từ điển (`scripts/release_local.py`, hàm `assemble`).
- **Học không làm lộ trình tiến lên.** `completedUnits` chỉ đổi khi bấm "Xác nhận đã hoàn tất" ở từng mục (`Curriculum.tsx`). Ôn thẻ không tác động tới nó.
- **Lịch sử ôn có đủ dữ liệu cho "hôm qua"** nhưng chưa màn nào hiện.
- **Menu có 13 mục ngang hàng.** Trang Ôn tập in mã như `n5-vocab-1428280` thay cho từ.

## 2. Mục tiêu

1. Mở trang chủ, không cuộn và không bấm, trả lời được: đang ở bài nào, hôm nay còn việc gì. Cuộn một lần là thấy hôm qua, ngày mai và phần trăm từng cấp (trên máy tính thì hôm qua và ngày mai nằm ngay dưới tranh).
2. Nhảy từ bài bất kỳ sang bài bất kỳ trong tối đa 4 lần bấm. Không bài nào bị khóa.
3. Học thẻ xong là phần trăm tự tăng, không phải xác nhận tay.
4. Toàn bộ 4.820 mục từ, kanji, ngữ pháp đều thuộc đúng một bài.
5. Mọi màn dùng chung một ngôn ngữ hình ảnh, đọc tốt ở nền sáng, nền tối, máy tính và điện thoại.

**Không làm đợt này:** ứng dụng iPhone (làm đợt sau, có thiết kế riêng), thêm học liệu mới, chấm phát âm bằng AI, bảng xếp hạng, cửa hàng, nhạc nền, tranh đổi theo giờ thật.

**Coi là thất bại nếu:**

- Mất hoặc sai lịch sử ôn đang có.
- Đẹp ở trang chủ nhưng bấm vào trong vẫn là giao diện cũ.
- Trông như bản sao Tooich hoặc Daily Lexis.

## 3. Các cách đã cân nhắc

| Việc | Đã chọn | Đã bỏ |
|---|---|---|
| Chia bài | **Nhịp Minna, giữ đúng cấp JLPT.** Bài 1–25 đủ kho N5, bài 26–50 đủ kho N4 | Bám sát sách: 127 từ N5 rơi xuống nửa sau, xong bài 25 vẫn chưa đủ N5. Chia thuần chủ đề: mất thứ tự ngữ pháp đã quen |
| Trang chủ | **Sân ga.** Bảng tên ga vốn ghi ga trước, ga này, ga sau | Bàn học: ấm cúng nhưng giống Tooich, chật trên điện thoại |

Hai lựa chọn trên do chủ dự án chốt. Các mục ghi *(đề xuất)* bên dưới là tôi tự quyết, sửa được khi duyệt.

## 4. Chia bài

| Cấp | Bài | Từ | Kanji | Ngữ pháp | Trung bình mỗi bài |
|---|---|---|---|---|---|
| N5 | 1–25 | 800 | 100 | 80 | 32 từ, 4 kanji, 3 ngữ pháp |
| N4 | 26–50 | 700 | 200 | 100 | 28 từ, 8 kanji, 4 ngữ pháp |
| N3 | 51–110 | 2.304 | 366 | 170 | 38 từ, 6 kanji, 3 ngữ pháp |

Với mức 8 mục mới mỗi ngày đang đặt sẵn, một bài N5 mất khoảng 5 ngày.

**Quy tắc xếp:**

1. Cấp của mục quyết định tuyến. Mục N5 chỉ nằm ở bài 1–25.
2. Mục N5 và N4 khớp với bài Minna thuộc cùng tuyến thì vào bài đó. Bài quá đông thì chuyển bớt sang bài kế.
3. Mục còn lại vào bài đang ít mục, ưu tiên cùng chủ đề. Kanji đi cùng bài có từ chứa chữ đó.
4. Ngữ pháp N5 và N4 xếp theo thứ tự sách trong phạm vi kho hiện có. N3 chia theo chủ đề. *(sửa khi lập kế hoạch: kho chưa gắn chủ đề cho từ nào, nên phải phân loại một lượt khi chia bài)*
5. Mỗi bài có từ 20 đến 50 từ. Tên bài tự đặt, không chép tên trong sách.

Script xếp nháp, sau đó rà tay danh sách từ chỉ khớp cách đọc. Chủ dự án xem lướt tên bài và 3 bài mẫu mỗi cấp trước khi phát hành.

**Bảng chữ** là "bài 0" ở đầu tuyến N5, không tính vào phần trăm. *(đề xuất)*

**Nơi lưu:** `content/course.json`, thư mục này không lên GitHub. Mỗi bài gồm số bài, cấp, tên tiếng Việt, nhãn ngữ pháp tiếng Nhật và danh sách mã mục. Khi phát hành, bảng này nằm trong phần `course` của gói học liệu:

- Bộ kiểm tra ở cơ sở dữ liệu không chặn phần thêm này, nên **không cần đổi cấu trúc cơ sở dữ liệu**.
- Mã mục giữ nguyên nên lịch sử ôn không đổi.
- Bảng nặng khoảng 92 KB. Gói mô tả vẫn dưới giới hạn gửi khoảng 1 MB.
- Mã nằm trong `course` phải tồn tại, không trùng và phủ đủ kho. Script phát hành kiểm tra và dừng nếu sai.

Nếu web mới gặp gói học liệu cũ chưa có `course`, trang chủ báo "Học liệu chưa chia bài" và Ôn tập vẫn chạy như cũ.

## 5. Quy tắc tiến độ

- **Đã học một mục:** mục đó có ít nhất một lượt ôn được tính lịch và chưa bị hoàn tác, hoặc được đánh dấu "đã biết".
- **Phần trăm của bài và của cấp:** số mục đã học chia tổng số mục, làm tròn xuống. Chỉ hiện 100% khi đủ hết.
- **Bài xong:** mọi mục trong bài đã học. Nghe và đọc là phần luyện thêm, chưa tính vào phần trăm vì hiện chưa lưu kết quả đồng bộ.
- **Đã học khác với đã thuộc.** Trang chủ ghi rõ "đã học", còn mức nhớ do lịch ôn lo.

**Bài đang học:**

1. Bài người học đã chọn trên máy này.
2. Chưa chọn thì lấy bài chứa mục *mới học gần nhất*. Ôn lại thẻ cũ không làm đổi bài.
3. Chưa học gì thì là bài 1.
4. Bài đang học vừa xong thì chuyển sang bài chưa xong kế tiếp trong tuyến, hết tuyến thì sang tuyến sau. Hết cả ba tuyến thì bảng ga báo hoàn thành.

**Nhảy bài:** app nhớ một chỗ đang dở gần nhất và hiện nút "Quay lại bài 14". Nhảy tiếp nhiều lần vẫn giữ chỗ dở đầu tiên. Quay lại hoặc học xong bài đó thì bỏ dấu giữ chỗ. Thẻ của bài cũ vẫn được nhắc ôn.

**"Tôi đã biết bài này":** đánh dấu cả bài và có thể bỏ đánh dấu. Mục đã biết không vào phần từ mới.

**Kiểm tra nhanh 10 câu:** lấy ngẫu nhiên 10 mục trong bài. Kết quả là lượt ôn thật, câu sai vào lịch ôn. Đúng từ 8 câu thì app hỏi có muốn đánh dấu cả bài là đã biết không, không tự đánh dấu. *(đề xuất)*

**Giới hạn cần biết:** dấu "đã biết", bài tự chọn và chỗ đang giữ chỉ lưu trong trình duyệt đó. Lượt học thật thì đồng bộ, nên máy chưa từng chọn bài sẽ tự đoán được bài. Máy đã chọn bài thì giữ lựa chọn của nó, kể cả khi máy khác học bài khác. Đồng bộ cả các dấu này cần đổi cơ sở dữ liệu, để đợt làm iPhone.

## 6. Các màn hình

**Menu còn 6 mục.** Mọi đường dẫn cũ vẫn mở được.

| Mục | Chứa |
|---|---|
| Trang chủ | Sân ga, ba ngày, tiến độ ba tuyến |
| Lộ trình | Ba tuyến, danh sách bài, chi tiết bài |
| Ôn tập | Thẻ đến hạn, Bài tập, Nghe đọc nói viết, phiên nhanh, chế độ học |
| Luyện đề | Đề JLPT |
| Sổ tay | Tra cứu, Ghi chú, Bộ thẻ |
| Tôi | Thống kê, Lịch học, Tài khoản và cài đặt, Liên hệ, Trạng thái |

### Trang chủ

```
┌ sân ga: bảng tên ga · tàu · núi · mèo ───────────────┐
│  Bạn đang ở N5, bài 14 / Nhờ vả / てください           │
│  ← Bài 13 ▬▬▬▬▬▬▬■▬▬▬▬▬▬▬ Bài 15 →                    │
│  [Học tiếp bài 14]  [Đổi bài khác]                   │
└──────────────────────────────────────────────────────┘
  (dải "Đang giữ chỗ ở N5 bài 14 · Quay lại", nếu có)
┌ Hôm qua ────┐ ┌ Hôm nay ────────┐ ┌ Ngày mai ───┐
│ bài, từ mới │ │ ☑ Ôn 18/18      │ │ bài, thẻ    │
│ đã ôn, quên │ │ ☐ Từ mới 0/8    │ │ đến hạn     │
└─────────────┘ └─────────────────┘ └─────────────┘
  N5 ▬▬▬▬▬▬▬●▬▬▬▬▬ 54%   N4 0%   N3 0%
```

- **Hôm qua:** bài học nhiều nhất, tối đa 5 từ mới, số thẻ đã ôn, số thẻ quên. Không học thì ghi "Hôm qua nghỉ" và nêu ngày học gần nhất, không trách móc.
- **Hôm nay:** thẻ đến hạn, từ và kanji mới, ngữ pháp mới của bài đang học. Mỗi dòng bấm được. Số mục mới theo giới hạn đang đặt. Nghe chỉ là gợi ý mở, không có ô tích vì chưa lưu kết quả.
- **Ngày mai:** số thẻ dự kiến đến hạn và mục mới dự kiến, ghi rõ là dự kiến.
- **Bài đang làm dở** hiện thành một dòng khi có.
- Khung kéo thả cũ bị bỏ. Điểm yếu chuyển sang Thống kê. Phiên nhanh, chế độ và giới hạn chuyển sang Ôn tập.

**Trường hợp khác:** chưa đăng nhập thì bảng ga hiện nút đăng nhập và Luyện đề. Mất mạng thì vẫn thấy tranh và lịch sử trên máy, kèm lời báo chưa tải được bài. Đang tải thì giữ nguyên khung để không giật.

### Lộ trình và chi tiết bài

- Bên trái là ba tuyến, mỗi tuyến một con tàu vẽ riêng. Bên phải là lưới bài, có ba trạng thái: xong, đang học, chưa học. Bài học dở hiện vòng phần trăm.
- N3 có 60 bài nên chia thành nhóm 10 bài. *(đề xuất)*
- Chi tiết bài có từ, kanji, ngữ pháp kèm dấu đã học, và các nút: Học bài này, Tôi đã biết, Kiểm tra nhanh.
- Nghe và đọc gợi ý theo cấp, chưa gắn riêng cho từng bài.

### Ôn tập và thẻ

- Thẻ lật giữ nguyên cách chấm, phím tắt và vuốt. Có thêm lượt "từ mới của bài".
- Danh sách trong Ôn tập hiện chữ Nhật và nghĩa thay cho mã, chỉ liệt kê mục cần chú ý. Lịch sử chi tiết vẫn mở được.

## 7. Ngôn ngữ hình ảnh

**Ý tưởng:** ga tàu Nhật. Bài là ga, cấp là tuyến, ba ngày là ba tấm vé.

| Thành phần | Quy định |
|---|---|
| Nền | Giấy `#f3ead8`, thẻ `#fffaf0`, viền nâu `#7d6850` dày 2px. Nền tối là sân ga ban đêm |
| Màu tuyến | N5 xanh lá `#6aa417`, N4 xanh dương `#35a0d3`, N3 cam `#ee7a22`. Chữ đặt trên màu tuyến là nâu đậm `#2c211a`, không dùng chữ trắng như bản phác vì khó đọc. Màu tuyến cũng dùng cho mục menu đang chọn |
| Điểm nhấn | Đỏ mặt trời `#d8402f` chỉ dùng cho "bạn đang ở đây". Nút chính vàng `#f0c24b` có gờ dưới |
| Chữ | M PLUS Rounded 1c, chữ tròn hợp biển ga và có đủ dấu tiếng Việt. Lưu tệp rút gọn trong app vì chính sách bảo mật chặn phông ngoài. Kanji dùng phông có sẵn trên máy |
| Tranh | SVG tự vẽ, mảng phẳng, một bộ nét. Có ở trang chủ, Lộ trình, màn hoàn thành và màn trống |
| Chuyển động | Tàu vào ga một lần khi mở hoặc đổi bài, nút lún xuống, thẻ lật. Tắt hết khi máy bật giảm chuyển động |

**Để không bị "nhựa" hay "AI":**

- Không emoji trong giao diện, thay 🔥 🎉 ☀️ bằng hình vẽ cùng bộ.
- Không kính mờ, không chuyển màu tím xanh, không bóng đổ nhiều lớp. Trời trong tranh được chuyển màu nhẹ.
- Mỗi màn chỉ một nút vàng.
- Câu chữ ngắn, nói thẳng, không khẩu hiệu.
- Không dùng linh vật, tranh hay bố cục phòng của Tooich và Daily Lexis. Mèo cam ở sân ga là nhân vật riêng.

**Mức tối thiểu:** chữ tương phản 4,5:1, nút cao 44px, dùng được bằng bàn phím, không tràn ngang ở 360px, trạng thái không chỉ phân biệt bằng màu.

## 8. Ràng buộc

- Hệ thống tên `staging` đang giữ dữ liệu học thật. Làm và thử trên máy, chỉ đưa lên khi chủ dự án đồng ý từng lần, có sao lưu trước.
- Phát hành học liệu mới cần chủ dự án đăng nhập tài khoản quản trị.
- Không đổi lịch FSRS, giao thức đồng bộ hay mã mục. Dữ liệu `completedUnits` cũ để yên, không dùng nữa.
- Không thêm thư viện chạy trong app. Thêm ghi công phông chữ vào `THIRD_PARTY_NOTICES.md`.
- Không thêm dòng đồng tác giả AI vào commit.

## 9. Kiểm thử

- **Chia bài:** đủ 4.820 mục, không trùng, không lạc cấp, mỗi bài 20–50 từ.
- **Tiến độ:** hoàn tác lượt ôn, mục đã biết, học qua nửa đêm, ôn thẻ cũ không đổi bài, nhảy nhiều lần, học hết tuyến, gói cũ không có `course`.
- **Giao diện:** luồng trang chủ → N4 bài 26 → quay lại N5 bài 14, chạy ở máy tính và điện thoại, nền sáng và tối. Các bài kiểm thử đang bám tên menu cũ phải cập nhật theo.
- Chạy đủ `pnpm verify` trước khi đưa lên.

## 10. Thứ tự làm

Mỗi chặng chạy được riêng và có thể xem trước khi làm tiếp.

1. Chia bài và đưa vào gói học liệu.
2. Quy tắc tiến độ và bài đang học.
3. Bộ màu, chữ, nút, tranh và menu 6 mục.
4. Trang chủ Sân ga.
5. Lộ trình, chi tiết bài, nhảy bài, đã biết, kiểm tra nhanh.
6. Ôn tập và thẻ lật.
7. Luyện đề, Sổ tay, Tôi.
8. Kiểm thử toàn bộ, sao lưu, xin phép rồi đưa lên.

## 11. Người làm tự quyết

Tên tệp và cách tách thành phần, nét vẽ chi tiết trong khung ở mục 7, câu chữ phụ, cách tạo tệp phông rút gọn.
