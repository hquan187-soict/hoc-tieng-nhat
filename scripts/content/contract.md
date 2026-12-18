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
- `printf '%s' '猫です。' | pnpm content:tts sample.m4a` dùng giọng Kyoko trên macOS. Kiểm bằng `pnpm content:test`.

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
### Bổ sung N5–N3 dùng riêng · 17/12/2026

owner duyệt cơ chế qua `internal review`. Hai loại nhãn là `community` và `internal`. Không loại nào là nhãn JLPT chính thức. Giữ tệp gốc và credit EDRDG theo [điều khoản](https://www.edrdg.org/edrdg/licence.html). Không tự đặt VERIFIED, quyền hay duyệt nội dung khi nhập.

TSV 8 cột cũ vẫn dùng cho cặp community đầy đủ. Lô bổ sung nối thêm ba cột tab `classification`, `rawRow`, `sense`. Trong lô trộn, dòng cũ ghi community và để trống hai cột cuối. Với mỗi từ điển có bổ sung, đặt `sha256` trong metadata jmdict hoặc kanjidic2 bằng SHA-256 của **XML đã giải nén**. Giữ nguyên version, URL, publisher, license, licenseUrl, status. Nghĩa Việt do người soạn đối chiếu đúng nghĩa đã chọn.

- **A · community.** Nếu bản OpenJLPT có word là kana và reading đúng chuỗi rỗng, ghi rawRow là số thứ tự phần tử JSON từ 1, sense là số nghĩa JMdict từ 1. Tệp raw và SHA phải khớp như trên. Chỉ lấy text = word = reading đích = reb nguyên văn, đúng một ent_seq phù hợp trên toàn XML, kiểm re_restr, re_nokanji, stagk, stagr và gloss. Giữ levelSource.raw (word, reading rỗng, level), rawRow, id dạng row:1, URL và SHA tệp. readingSource=jmdict. Không nối/tách dị bản, không tự chuyển mục mơ hồ sang B.
- **B · internal.** Để rawRow trống. Tạo INPUT/internal.json có version và items, chỉ chứa shortlist của dự án. Mỗi hàng khớp nguyên văn id, level, kind, sourceId, text, reading, meaningVi, sense với TSV. Các trường là chuỗi. Thêm topic, reason cụ thể và pool=shortlist. Từ dùng sense từ 1, chữ để sense rỗng và dùng literal làm sourceId. Validator ghi UCS cho chữ. Không dùng lessonHits hoặc âm của cả từ làm chứng cứ duy nhất. Nhãn B lưu phiên bản, SHA sổ, ID, lý do, chủ đề và tham chiếu từ điển, không gán URL OpenJLPT. Lô chỉ B không cần jlpt trong sources.json hoặc thư mục openjlpt.

Ví dụ sổ giả, không nhập vào kho thật

```json
{"version":"test1","items":[{"id":"k","level":"N5","kind":"kanji","sourceId":"山","text":"山","reading":"やま","meaningVi":"núi","sense":"","pool":"shortlist","topic":"đi lại","reason":"Đọc địa hình trên biển chỉ đường"}]}
```

Làn giữ hồ sơ dự phòng và HOLD ngoài sổ. Gửi SHA sổ để main ghim độc lập trước khi nhập B. Biến INTERNAL_SHA256 lấy từ mốc ghim, không tự băm lại sổ vừa sửa để vượt kiểm. Dùng lệnh cũ cho lô chỉ A. Với B hoặc A+B, đổi cap theo làn và dùng đầu ra mới.

```sh
cap=n5
pnpm content:import "build/input/$cap" "build/out/$cap" --internal-sha256 "${INTERNAL_SHA256:?thiếu SHA sổ}" &&
  pnpm content:stats "build/out/$cap"
```

Importer đọc lại nguồn và sổ. Stats chỉ kiểm bản xuất, gồm ràng buộc evidenceSha256 với nội dung, âm và provenance. SHA giúp phát hiện thay đổi, không chứng thực người chọn hay bản dịch. Kiểm lại trên cây gộp trước tích hợp để phát hiện trùng ID, cặp chuẩn hóa, chữ và ent_seq có liên quan đến bổ sung. Trùng ent_seq giữa hai dòng cũ giữ quy tắc cũ. Không cộng reserve, HOLD hay kết quả từ nhiều lần xuất. Đối chiếu đồng âm, biến thể và mục tiêu học bằng mẫu riêng.

### Câu điền từ

Đối chiếu [định dạng xuất](https://tatoeba.org/en/downloads), [kho Nhật](https://downloads.tatoeba.org/exports/per_language/jpn/) và [điều khoản mục 6](https://tatoeba.org/en/terms_of_use). Tất cả TSV dưới đây không tiêu đề, UTF-8. Dùng cùng ngày xuất trong version của tatoeba.

- `jpn_sentences_detailed.tsv` gồm id, lang, text, username, created, modified. Tệp này không có giấy phép riêng của câu.
- `sentence-rights.tsv` là bảng đối chiếu cục bộ do người kiểm chuẩn bị, gồm id, author, modified, license, status, text. Tra từng [trang câu](https://tatoeba.org/en/sentences/show/1) theo ID, ghi đúng tác giả, phiên bản văn bản và giấy phép. Chỉ dùng VERIFIED khi đã đối chiếu. Nếu username khác tác giả, trống hoặc không rõ quyền thì HOLD. Không tự điền từ giấy phép chung. FIXTURE dành riêng cho test.
- Chấp nhận [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) hoặc [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). CC0 cần thêm `jpn_sentences_CC0.tsv` gồm id, lang, text, modified trùng khớp. Không dùng audio hay bản dịch liên kết.
- Giữ URL câu, tác giả, ID, giấy phép và ngày sửa trên câu điền từ. Khi hiển thị ghi rõ đã tạo chỗ trống. Dấu kiểm SHA-256 giúp phát hiện chỉnh nhầm câu hoặc credit sau nhập, không thay thế kiểm quyền.

Bài nghe trong manifest v2 và câu hỏi có audio trong items.json có thể có `segments: [{text, start, end, ruby?}]`. Mốc tính bằng giây từ đầu tệp, liên tiếp từ 0 đến durationSeconds, gồm start và loại end. Nối text phải khớp lời thoại. Nếu có, ruby là mảng `{text, reading?}` giữ nguyên chữ gốc. Bản cũ thiếu segments vẫn phát nguyên bài.
