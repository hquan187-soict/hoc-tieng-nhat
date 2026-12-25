# Ghi công và phạm vi sử dụng

Tác giả giữ bản quyền mặc định đối với mã nguồn và tài sản gốc của dự án. Các thành phần bên thứ ba tuân theo giấy phép riêng. Kho mã này không cấp giấy phép chung cho việc sử dụng lại hoặc phân phối sản phẩm.

## Thành phần đi kèm

- **FSRS-6** sử dụng [TS-FSRS](packages/fsrs/TS-FSRS-LICENSE) và [FSRS binding](packages/fsrs/BINDING-LICENSE) của Open Spaced Repetition, cùng [Swift FSRS](apps/ios/Packages/HTNCore/Vendor/FSRS-LICENSE) của Ben Smiley. Giữ nguyên các thông báo MIT khi phân phối lại các thành phần này.
- **Âm thanh luyện nghe mẫu** được tổng hợp từ lời thoại tiếng Nhật với HTS Voice Mei của MMDAgent Project Team, © Nagoya Institute of Technology, Department of Computer Science. Các đoạn được kết xuất thành tệp WAV. Xem [thông báo gốc](apps/ios/HTN/OfflineFixture/P11/MEI-LICENSE.txt) và [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Rounded M+ 1c** (Medium và ExtraBold), © 2016 The Rounded M+ Project Authors, dùng cho chữ trên web. Bộ chữ đã rút gọn còn chữ Latin, dấu tiếng Việt và kana. Xem [SIL Open Font License 1.1](apps/web/src/fonts/OFL.txt).
- **Tranh từ vựng** trong [apps/web/public/hinh](apps/web/public/hinh) và danh mục ảnh `Pictures` của ứng dụng iPhone: All emojis designed by [OpenMoji](https://openmoji.org/) – the open-source emoji and icon project. License: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Tranh giữ nguyên, chỉ chọn lọc và đặt trên nền màu giấy.
- Các thư viện cài qua pnpm có phiên bản cụ thể trong [lockfile](pnpm-lock.yaml). Giấy phép nằm trong từng gói. Kiểm tra lại thông báo cần đi kèm trước khi phân phối bản biên dịch.

## Nguồn dùng để biên soạn học liệu riêng

Repo chỉ kèm dữ liệu mẫu và công cụ nhập. Danh sách dưới đây ghi nhận nguồn của kho cá nhân, không cấp quyền phân phối kho đó.

- **JMdict và KANJIDIC2**, © James William Breen và Electronic Dictionary Research and Development Group. Dữ liệu được chọn lọc, dịch nghĩa sang tiếng Việt, rút gọn cách đọc và bổ sung bài tập. Xem [điều khoản EDRDG](https://www.edrdg.org/edrdg/licence.html) và [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Nhãn cấp độ** tham khảo [OpenJLPT v0.2.0](https://github.com/evanclan/OpenJLPT/releases/tag/v0.2.0), [Jonathan Waller](https://www.tanos.co.uk/jlpt/) và EDRDG. Chỉ đối chiếu chữ và cách đọc. Xem [ghi công của OpenJLPT](https://github.com/evanclan/OpenJLPT/blob/v0.2.0/NOTICE.md). Đây là nhãn tham khảo của cộng đồng.
- **Kyoko** là giọng hệ thống macOS dùng tại máy cá nhân. Không đưa bản thu, gói xuất hoặc tệp chứa các bản thu đó vào Git hay bản phát hành. Xem [điều khoản phần mềm Apple](https://www.apple.com/legal/sla/).

Khi nhập dữ liệu khác, giữ riêng thông tin nguồn, tác giả, phiên bản, giấy phép và phần đã sửa. Một mã nguồn trong [dữ liệu kiểm thử](packages/content/fixtures/n5-source-audit.json) chỉ minh họa trạng thái đánh giá.
