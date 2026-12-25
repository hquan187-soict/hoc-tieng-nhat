# Kế hoạch: nâng cấp cách học

**Goal:** Phiên âm giảm dần, bài chia bốn phần, mini test có dấu ga và giao diện gọn hơn trên web và iPhone.

**Spec:** [2026-12-25-nang-cap-hoc-design.md](../specs/2026-12-25-nang-cap-hoc-design.md)

**Cách làm:** làm liền trong phiên hiện tại, không dừng giữa các đợt, kiểm thử trọn bộ một lần ở cuối. Không commit, không đụng máy chủ và iPhone thật cho tới khi được duyệt.

## Review Focus

1. Gói học liệu cũ không có `test`, `ruby`, `pictures`: bài học vẫn mở, mini test ẩn, không lỗi.
2. Câu hỏi cách đọc ở chế độ "Luôn hiện": chữ trên đề không lộ đáp án.
3. Đạt dấu ga rồi làm lại kém: dấu và ngày còn nguyên, cả khi đồng bộ qua máy kia.
4. Bài hết ngữ pháp hoặc hết kanji: "Học tiếp" vẫn đủ 8 mục, không ra phiên trống.
5. Bấm loa ở thẻ đầu tiên ngay sau khi mở ứng dụng: nghe đủ âm đầu.
6. Đổi bài nghe đang phát sang phần khác: tiếng cũ phải dừng.

## Đợt 0: học liệu

- [x] `course.py`: `order` xếp lại từ trong bài, không chuyển bài. `test_course.py` kiểm số mục từng bài không đổi.
- [x] `lesson_tests.py` (mới): đọc bảng ngữ pháp viết tay, sinh ô câu hỏi, phiên âm và tranh; kiểm từng câu (đáp án nhiễu không đúng, đủ 4 lựa chọn, ghép mảnh ra đúng câu).
- [x] Bảng riêng tư: 350 câu ngữ pháp, bài nghe theo bài và 4 lựa chọn, tranh, thứ tự từ; thêm bài nghe cho N5; sửa phiên âm bài nghe; 私 đọc わたし.
- [x] `release_local.py`: gắn dữ liệu mới vào `course`. Xuất bản 4 và xem kích thước.

## Đợt 1: chữ và âm thanh

- [x] Đo loa trước khi sửa trên Chrome và máy giả lập.
- [x] `ruby.ts`, `Ruby.swift`: bộ đọc `漢字[かな]`, canh kana, quy tắc theo cấp. Tình huống chung trong `course-cases.json`.
- [x] Cài đặt `htn-ruby` ở trang bài học và phần Tôi; dùng ở thẻ, danh sách, nghe, tra cứu, mini test.
- [x] Bảng chữ: bấm nghe từng chữ, phần đố chữ.
- [x] Chuẩn bị loa sớm, đo lại.

## Đợt 2: bốn phần và Ôn tập

- [x] `days.ts`, `CourseDays.swift`: chia ba loại, thêm `kanji` cho phiên theo phần. Thêm tình huống.
- [x] Trang bài học bốn tab, tiến độ riêng, bài nghe trong bài, "đã nghe".
- [x] `review.ts`, `ReviewBoard.swift`: bảng ôn. Màn Ôn tập mới, giữ hoàn tác, mục tiêu nhớ, đồng bộ và lịch sử.

## Đợt 3: mini test

- [x] `mini-test.ts`, `MiniTest.swift`: chọn câu, chấm, danh sách từ sai.
- [x] Màn mini test hai nền tảng theo bản phác, đóng dấu, dấu trên lộ trình và bài.
- [x] Phiên theo danh sách mục cho "Ôn các từ vừa sai" và "Ôn riêng".
- [x] Tranh OpenMoji cho web và iPhone, ghi công.

## Đợt 4: giao diện

- [x] Nút sáng tối, hàng nút lọc, thẻ Tra cứu, Kỹ năng đúng cấp, đầu trang trên điện thoại, năm tab "Tôi", ô Bài tập, chữ kỹ thuật.

## Kiểm cuối

- [x] `pnpm verify`, kiểm thử giao diện iPhone, ảnh sáng tối ở điện thoại và máy tính.
- [ ] Báo kết quả, rồi hỏi trước khi commit, đẩy lên máy chủ và cài iPhone.
