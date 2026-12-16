# JSON soạn học liệu P14

`pnpm content:stats [thư-mục]` đọc mọi tệp JSON dưới `content/<n5|n4|n3>/<loại>/` theo mặc định. Mỗi tệp là một mục hoặc mảng mục. Đếm riêng từng cấp, mỗi dòng lỗi là một mục lỗi hoặc tệp không đọc được. Mã thoát khác 0 khi có lỗi. Thư mục trống cho số 0, không chứng minh đủ chỉ tiêu.

Mẫu tự soạn cho `grammar/items.json`

```json
[{"id":"n5-grammar-001","level":"N5","point":"です","content":"猫です。","question":"猫（　）。","answer":"です","explanation":"Dạng lịch sự"}]
```

`reading` và `listening` bỏ `point`, dùng `content` làm đoạn đọc hoặc lời thoại. Mỗi mục có một đáp án chuỗi. Nếu thêm `choices`, cần 2–8 lựa chọn khác nhau, chứa đúng một đáp án. ID duy nhất toàn bộ, nội dung không lặp trong cùng loại. Mục tự soạn có thể bỏ `source`. Với nguồn ngoài, lưu `source` gồm url, id, license, version. Kiểm tự động chỉ kiểm cấu trúc, cần đọc mẫu để đánh giá nghĩa và ngữ cảnh.

## Nhập từ và chữ

`pnpm content:import INPUT OUTPUT` đọc dữ liệu đã chọn tại máy, ghi `OUTPUT/n5/{vocabulary,kanji}/import.json` theo cấp tương ứng. Chọn thư mục mới để tránh ghi đè. Xem ví dụ tự tạo trong `test_pipeline.py`.

- `sources.json` ánh xạ jlpt, jmdict, kanjidic2, tatoeba sang metadata. Chỉ đặt VERIFIED sau khi xác minh publisher, url, version, license, licenseUrl. Nguồn chưa rõ giữ HOLD. FIXTURE chỉ dùng cho dữ liệu thử.
- `jlpt.tsv` có tiêu đề id, level, kind, sourceId, text, reading, meaningVi, sentenceId cách nhau bằng tab. Dùng mã ent_seq trong `jmdict.xml` cho vocabulary và chính ký tự trong `kanjidic2.xml` cho kanji. Nghĩa Việt và cách đọc mục tiêu do người nhập chọn.
- Để trống sentenceId nếu không dùng câu điền từ. Cần ít nhất hai mục phân biệt cùng loại cùng cấp để sinh lựa chọn.
- `printf '%s' '猫です。' | pnpm content:tts sample.aiff` dùng giọng Kyoko trên macOS. Kiểm bằng `pnpm content:test`.

## Một lệnh cho từng làn

Từ thư mục gốc worktree, đặt dữ liệu cục bộ đã kiểm vào `build/input/n5/`. Đổi n5 thành n4 hoặc n3 tại biến đầu dòng. Dùng thư mục đầu ra mới cho mỗi lần thử.

```sh
cap=n5 && pnpm content:import "build/input/$cap" "build/out/$cap" && pnpm content:stats "build/out/$cap"
```

Lệnh không truy cập nguồn. Bản ghi xuất theo thứ tự chọn trong jlpt.tsv, giữ lần đầu khi trùng từ và cách đọc hoặc trùng chữ. Nếu thiếu bằng chứng cho một câu đã chọn, cả lô dừng trước khi ghi. Bỏ liên kết câu đó khỏi lựa chọn để chỉ nhập từ. Không dùng lại đầu ra từ lần chạy lỗi.

### Nhãn tham khảo

Dùng [OpenJLPT v0.2.0](https://github.com/evanclan/OpenJLPT/releases/tag/v0.2.0), [cấu trúc](https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/README.md) và [NOTICE](https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/NOTICE.md). Giữ credit OpenJLPT, Jonathan Waller và EDRDG, giấy phép [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

- Đặt bản nguyên gốc từ `https://raw.githubusercontent.com/evanclan/OpenJLPT/v0.2.0/data/json/` vào INPUT/openjlpt/ theo đường dẫn tương đối `vocab/n5.json` và `kanji/n5.json`. Mỗi cấp chỉ cần phần tương ứng.
- Trong sources.json, jlpt dùng version `v0.2.0`, license `CC BY-SA 4.0`, url trang phát hành, publisher, licenseUrl và sha256 là object ánh xạ từng đường dẫn tương đối sang SHA-256 hex thường của tệp đã đối chiếu. Đây là mã tự tính để phát hiện đổi tệp sau khi ghim, không chứng thực tác giả.
- Chỉ đối chiếu level và word + reading (NFKC, chuẩn hóa khoảng trắng) hoặc character. Không nhập examples hay meanings từ OpenJLPT. Lưu classification=community. [JLPT không phát hành danh mục chính thức](https://ftp.jlpt.jp/tw/reference/pdf/guidebook_s_e.pdf#page=10).
- Bù thiếu bằng cách đối chiếu lại cách viết và cách đọc bị bỏ sót, loại trùng xuyên cấp từ N5 lên N3. Nếu vẫn thiếu, đề xuất bộ bổ sung nội bộ từ JMdict_e/KANJIDIC2 theo [điều khoản EDRDG](https://www.edrdg.org/edrdg/licence.html), tự dịch Việt và ghi tiêu chí chọn riêng. Chưa tính bộ này vào nhãn OpenJLPT. Báo thiếu cho main thay vì sửa tệp ghim hoặc tự nâng cấp độ.

### Câu điền từ

Đối chiếu [định dạng xuất](https://tatoeba.org/en/downloads), [kho Nhật](https://downloads.tatoeba.org/exports/per_language/jpn/) và [điều khoản mục 6](https://tatoeba.org/en/terms_of_use). Tất cả TSV dưới đây không tiêu đề, UTF-8. Dùng cùng ngày xuất trong version của tatoeba.

- `jpn_sentences_detailed.tsv` gồm id, lang, text, username, created, modified. Tệp này không có giấy phép riêng của câu.
- `sentence-rights.tsv` là bảng đối chiếu cục bộ do người kiểm chuẩn bị, gồm id, author, modified, license, status, text. Tra từng [trang câu](https://tatoeba.org/en/sentences/show/1) theo ID, ghi đúng tác giả, phiên bản văn bản và giấy phép. Chỉ dùng VERIFIED khi đã đối chiếu. Nếu username khác tác giả, trống hoặc không rõ quyền thì HOLD. Không tự điền từ giấy phép chung. FIXTURE dành riêng cho test.
- Chấp nhận [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) hoặc [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). CC0 cần thêm `jpn_sentences_CC0.tsv` gồm id, lang, text, modified trùng khớp. Không dùng audio hay bản dịch liên kết.
- Giữ URL câu, tác giả, ID, giấy phép và ngày sửa trên câu điền từ. Khi hiển thị ghi rõ đã tạo chỗ trống. Dấu kiểm SHA-256 giúp phát hiện chỉnh nhầm câu hoặc credit sau nhập, không thay thế kiểm quyền.
