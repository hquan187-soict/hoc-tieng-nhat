# Lộ trình theo bài và giao diện Sân ga: kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mở trang chủ là biết đang ở bài nào, hôm qua, hôm nay, ngày mai học gì, đã được bao nhiêu phần trăm, và nhảy được sang bài bất kỳ, trong một giao diện sân ga vẽ tay thống nhất toàn app web.

**Architecture:** Một script chia 4.820 mục vào 110 bài và gắn bảng đó vào manifest học liệu (`course`). Web đọc bảng, tính tiến độ từ lịch sử FSRS đang có bằng các hàm thuần, rồi truyền một đối tượng `Study` duy nhất từ khung app xuống các màn. Giao diện đổi bằng cách thay bộ biến màu trong `app.css` và làm lại từng màn.

**Tech Stack:** React 19.3, react-router 7, TypeScript 7, Vite 8, vitest 4, Playwright 1.58, idb; Python 3 thư viện chuẩn cho học liệu; `uvx fonttools` chỉ để tạo phông.

**Spec:** [2026-12-25-lo-trinh-san-ga-design.md](../specs/2026-12-25-lo-trinh-san-ga-design.md). Mã nguồn bản phác: [2026-12-25-san-ga-phac.html](../specs/2026-12-25-san-ga-phac.html). Khi hai bên khác nhau, spec thắng (bản phác còn chữ trắng trên màu tuyến và N4 màu cũ).

## Global Constraints

- Chỉ sửa web và script học liệu. Không đụng `apps/ios`, `supabase/migrations`, `packages/fsrs`, giao thức đồng bộ, mã mục.
- `htn-staging` là dữ liệu học thật. Mọi thử nghiệm chạy trên máy. Không chạy `pnpm deploy:staging` trước khi chủ dự án đồng ý ở Task 8.
- `/content/` không lên git. Repo công khai: không commit từ vựng, bảng `course.json` hay tệp MinnaNoDS.
- Làm trên nhánh `feat/san-ga`. Commit không có dòng `Co-Authored-By` hay ghi chú AI nào.
- Không thêm thư viện vào `package.json`.
- N5 = bài 1–25, N4 = 26–50, N3 = 51–110. Mỗi bài 20–50 từ. Đủ 4.820 mục, mỗi mục đúng một bài.
- Phần trăm làm tròn xuống, chỉ 100% khi đủ. Dùng chữ "đã học", không dùng "đã thuộc".
- Chữ trên màu tuyến và nút vàng luôn là `#2c211a`. Đỏ `#d8402f` chỉ cho "bạn đang ở đây".
- Mỗi màn tối đa một nút vàng (`.primary`). Không emoji, không kính mờ, không chuyển màu tím xanh, không bóng nhiều lớp.
- Tương phản chữ ≥ 4,5:1, vùng bấm ≥ 44px, dùng được bằng bàn phím, không tràn ngang ở 360px, tắt chuyển động khi máy yêu cầu, trạng thái luôn có chữ hoặc hình kèm màu.
- Chỉ có thẻ và câu gọi nhớ làm tăng phần trăm. Câu trắc nghiệm trong Bài tập là nhận diện nên không tính, màn Bài tập phải nói rõ điều này.

## Review Focus

1. Vừa học 8 từ mới xong, FSRS hẹn xem lại sau 1–10 phút. Dòng "Ôn 18/18" không được nhảy thành "18/26"; phần này hiện riêng. (Task 2)
2. Đã đủ 8 mục mới hôm nay mà vẫn bấm "Học tiếp bài". Phải có lượt mới, không gặp màn trống. (Task 2)
3. Tải lại trang giữa phiên từ mới. Mục đã chấm không quay lại làm từ mới. (Task 6)
4. Bản học liệu sau đổi cách chia bài. Bài đã chọn hoặc chỗ giữ trỏ tới số không còn thì bỏ qua, không lỗi. (Task 2)
5. Tài khoản mới tinh. Trang chủ hiện bài 1, 0% và "Chưa có lượt học nào", không hiện "Hôm qua nghỉ". (Task 2, Task 4)

## Cấu trúc tệp

| Tệp | Việc |
|---|---|
| `scripts/content/course.py` (mới) | Chia bài, kiểm tra, in bảng để duyệt |
| `scripts/content/test_course.py` (mới) | Kiểm thử bằng dữ liệu giả |
| `content/course-seed.json` (mới, riêng tư) | Tên bài, ngữ pháp từng bài, chủ đề từng từ. Người soạn viết tay |
| `content/course.json` (mới, riêng tư) | Kết quả chia bài |
| `scripts/content/catalog.py`, `scripts/release_local.py` | Bỏ qua hai tệp trên khi đếm; gắn `course` vào manifest |
| `apps/web/src/course.ts` (mới) | Kiểu bài học, tiến độ, bài đang học, nhảy bài |
| `apps/web/src/days.ts` (mới) | Hôm qua, hôm nay, ngày mai |
| `apps/web/src/use-study.ts` (mới) | Tải học liệu một lần, gộp thành `Study` |
| `apps/web/src/nav.ts` (mới) | 6 mục menu và tab con |
| `apps/web/src/art.tsx` (mới) | Icon, cảnh sân ga, tàu, mèo |
| `apps/web/src/fonts/` (mới) | Hai tệp phông rút gọn và `OFL.txt` |
| `apps/web/src/Home.tsx` (mới) | Trang chủ, thay `Today.tsx` |
| `apps/web/src/Roadmap.tsx` (mới) | Ba tuyến và chi tiết bài, thay `Curriculum.tsx` |
| `apps/web/src/SessionPanel.tsx` (mới) | Phần kế hoạch, phiên nhanh, giới hạn tách từ `Today.tsx` |
| `apps/web/e2e/course-fixture.ts`, `roadmap.pw.ts` (mới) | Học liệu v2 giả có `course`, luồng chính |

---

### Task 1: Chia bài và đưa vào gói học liệu

**Files:**
- Create: `scripts/content/course.py`, `scripts/content/test_course.py`, `content/course-seed.json`, `content/course.json`
- Modify: `scripts/content/catalog.py` (`stats`), `scripts/release_local.py` (`assemble`, `main`), `docs/operations.md`

**Interfaces:**
- Produces: manifest có thêm khóa `course`:

```json
{"schemaVersion": 1, "lessons": [{"n": 14, "level": "N5", "title": "Nhờ vả", "ja": "てください", "items": ["n5-vocab-…"]}]}
```

- Produces (Python): `LINES: dict[str, tuple[int, int]]`, `read_book(path) -> dict[tuple[str, str], int]`, `match(row, book) -> tuple[int, bool] | None` (số bài, khớp cả chữ lẫn cách đọc), `build(rows, seed, book) -> dict`, `validate(course, rows) -> None` (sai thì `ValueError`).

- [ ] **Step 1: Tạo nhánh và commit tài liệu**

```bash
git switch -c feat/san-ga
git add docs/superpowers && git commit -m "Thiết kế và kế hoạch lộ trình Sân ga"
```

- [ ] **Step 2: Viết kiểm thử thất bại trong `test_course.py`**

Dùng `unittest`, từ giả tự sinh, không đọc `content/`. Hàm phụ `rows(level, words, kanji, grammar)` sinh mục có `id`, `level`, `kind`, `text`, `reading`.

```python
def test_every_item_once_within_level_and_size(self):
    course = build(self.rows, self.seed, self.book)
    validate(course, self.rows)
    self.assertEqual([x['n'] for x in course['lessons']], list(range(1, 111)))
    placed = [i for x in course['lessons'] for i in x['items']]
    self.assertEqual(sorted(placed), sorted(r['id'] for r in self.rows))

def test_book_lesson_wins_only_inside_its_line(self):
    # từ N5 ở bài 14 của sách -> bài 14; từ N5 ở bài 30 -> không nằm ngoài 1..25
def test_ambiguous_reading_uses_text(self):
    # 橋/はし bài 23 và 箸/はし bài 7: match() trả đúng bài theo chữ, exact=True
def test_verb_matches_masu_form(self):
    # 食べる khớp 食べます, 書く khớp 書きます, 勉強 khớp 勉強します
def test_overflow_moves_to_next_lesson(self):
    # 70 từ cùng khớp bài 3 -> bài 3 có 50 từ, không từ nào mất
def test_kanji_follows_a_word_containing_it(self):
    # 食 đứng ngay sau 食べる trong items
def test_pin_overrides_book(self):
def test_validate_rejects(self):
    # mã lạ, mã trùng, thiếu mã, sai cấp, bài 19 từ, bài 51 từ, tên trống: mỗi ca một ValueError
def test_stats_ignores_course_files(self):
    # stats(root) với course.json và course-seed.json ở gốc: errors == []
```

- [ ] **Step 3: Chạy, thấy lỗi**

Run: `pnpm content:test` · Expected: FAIL, `No module named 'course'`

- [ ] **Step 4: Viết `course.py`**

Tệp seed: `{"lessons": [{"n", "title", "ja", "grammar": [mã]}], "topics": {tên: [số bài]}, "words": {mã: tên chủ đề}, "pin": {mã: số bài}}`.

Thuật toán của `build`, xử lý từng cấp, mục luôn duyệt theo thứ tự mã để chạy lại ra cùng kết quả:

1. Từ có `pin` vào bài đó. Từ N5/N4 khớp sách trong phạm vi tuyến vào bài đó. So khớp cả chữ và cách đọc trước, chỉ cách đọc sau.
2. Từ còn lại vào bài ít từ nhất trong danh sách bài của chủ đề nó. Thiếu chủ đề thì `ValueError` nêu mã.
3. Bài trên 50 từ đẩy phần dư sang bài kế (bài cuối đẩy ngược). Bài dưới 20 từ lấy từ không `pin` ở bài gần nhất còn trên 20.
4. Kanji vào bài sớm nhất cùng cấp có từ chứa chữ đó, tối đa 8 (N5), 16 (N4), 12 (N3) chữ mỗi bài; đầy thì bài kế có chứa, không có thì bài ít kanji nhất.
5. `items` = từ theo thứ tự, mỗi kanji ngay sau từ đầu tiên chứa nó, ngữ pháp cuối bài theo thứ tự seed.

`read_book` đọc YAML bằng biểu thức chính quy: dòng `- id: [bài, số]`, `kanji: "…"`, `kana: "…"`. Bỏ `[な]`, phần trong ngoặc, `〜`, tiền tố `お`/`ご`; so cả dạng ます của động từ.

CLI: `--book TỆP` ghi `content/course.json` và in các từ chỉ khớp cách đọc; `--check` chỉ kiểm tra; `--show N` in từ, kanji, ngữ pháp của bài N kèm nghĩa.

- [ ] **Step 5: Nối vào phát hành**

`stats()` bỏ qua đúng hai tệp `course.json`, `course-seed.json` ở gốc kho. `assemble()` đọc `content/course.json`, gọi `validate(course, <các mục từ, kanji, ngữ pháp>)`, thêm `course=course` vào `manifest`. `main()` báo `parser.error` khi thiếu tệp, chỉ rõ lệnh tạo.

- [ ] **Step 6: Chạy lại** · Run: `pnpm content:test` · Expected: `OK`

- [ ] **Step 7: Soạn `content/course-seed.json`**

- Tên và nhãn ngữ pháp N5, N4: lấy từ hai hằng `N5`, `N4` trong bản phác, chỉnh cho khớp ngữ pháp thật của bài. N3: 30 chủ đề, mỗi chủ đề hai bài liền nhau, tên hai bài khác nhau.
- 350 điểm ngữ pháp: gán hết, N5 và N4 theo thứ tự sách, mỗi bài ít nhất 1 điểm.
- Phân loại chủ đề cho từ không khớp sách trong tuyến: 313 từ N5, 422 từ N4, 2.304 từ N3. Đọc nghĩa từng từ và ghi tay theo lô 300 từ. Không dùng luật từ khóa trên nghĩa tiếng Việt.
- 30 chủ đề N3: gia đình, tính cách, cảm xúc, cơ thể và bệnh, ăn uống, quần áo và ngoại hình, nhà ở, đồ dùng, mua bán, tiền bạc, trường học, thi cử, nghề nghiệp, công ty, họp và liên lạc, giao thông, du lịch, thành phố, thiên nhiên, thời tiết và thiên tai, động vật và cây cối, thể thao, văn hóa nghệ thuật, truyền thông, chính trị và pháp luật, kinh tế và công nghiệp, khoa học, thời gian và số lượng, suy nghĩ và lời nói, trạng từ và từ nối.

- [ ] **Step 8: Tạo bảng thật và rà**

```bash
mkdir -p build/minna
curl -fsSL https://raw.githubusercontent.com/vitto4/MinnaNoDS/19ceb018cabd5487c41a70aae4271eb7e362e554/minna-no-ds.yaml -o build/minna/minna-no-ds.yaml
python3 -B scripts/content/course.py --book build/minna/minna-no-ds.yaml
python3 -B scripts/content/course.py --check && pnpm content:stats
```

Expected: 110 bài, 4.820 mục, 3.804 từ, 666 kanji, 350 ngữ pháp, không lỗi. Rà tay toàn bộ từ chỉ khớp cách đọc (khoảng 75 từ N5, 40 từ N4); từ sai nghĩa thì thêm `pin` rồi chạy lại.

- [ ] **Step 9: Xuất thử** · Run: `python3 -Bu scripts/release_local.py --export 3` · Expected: in `4820 entries`; `manifest` khi `JSON.stringify` dưới 1.000.000 byte.

- [ ] **Step 10: Chủ dự án duyệt.** Gửi bảng 110 tên bài và nội dung bài 1, 14, 25, 26, 38, 50, 51, 80, 110. Sửa theo góp ý. Task 2 đến 7 dùng dữ liệu giả nên không phải chờ bước này.

- [ ] **Step 11: Ghi lệnh vào `docs/operations.md` rồi commit**

```bash
git add scripts docs/operations.md && git status --short   # không được có content/
git commit -m "Chia học liệu thành 110 bài và gắn vào gói phát hành"
```

---

### Task 2: Tiến độ, bài đang học và ba ngày

**Files:**
- Create: `apps/web/src/course.ts`, `course.test.ts`, `days.ts`, `days.test.ts`
- Modify: `apps/web/src/workspace.ts` (`WorkspaceState`), `apps/web/src/catalog.tsx` (`Catalog`), `apps/web/src/planner.ts`, `planner.test.ts`

**Interfaces:**
- Consumes: khóa `course` của Task 1; `MemoryProjection` từ `@htn/fsrs`; `localDay` từ `workspace.ts`.
- Produces:

```ts
// workspace.ts, thêm vào WorkspaceState
lesson?: number        // bài đã chọn trên máy này
heldLesson?: number    // chỗ đang giữ
// catalog.tsx: Catalog có thêm course?: unknown

// course.ts
export type Lesson = { n: number; level: Level; title: string; ja: string; items: string[] }
export type Progress = { learned: Set<string>; firstAt: Map<string, number> }  // khóa là entry.id
export function readCourse(value: unknown, entries: ContentEntry[]): Lesson[] | undefined
export function readProgress(entries: ContentEntry[], units: MemoryProjection['units'], marks: WorkspaceState['marks']): Progress
export function percent(items: string[], learned: ReadonlySet<string>): number
export function currentLesson(course: Lesson[], progress: Progress, chosen?: number): Lesson | undefined
export function heldLesson(course: Lesson[], progress: Progress, held?: number): Lesson | undefined
export function jumpTo(state: WorkspaceState, course: Lesson[], progress: Progress, n: number): WorkspaceState
export function markLesson(state: WorkspaceState, lesson: Lesson, known: boolean): WorkspaceState

// days.ts
export type Count = { done: number; total: number }
export type Days = {
  yesterday: { lesson?: Lesson; fresh: string[]; reviewed: number; forgotten: number; lastStudied?: string }
  today: { review: Count; again: number; words: Count; grammar: Count }
  tomorrow: { due: number; fresh: number; lesson?: Lesson }
}
export function threeDays(input: { course: Lesson[]; entries: ContentEntry[]; units: MemoryProjection['units']
  progress: Progress; lesson?: Lesson; newCap: number; now: Date }): Days
export function batch(today: Days['today'], newCap: number, only?: 'tu' | 'ngu-phap'): { words: number; grammar: number }

// planner.ts: tham số thứ tư của buildPlan thêm lesson?: ReadonlySet<string>
```

- [ ] **Step 1: Viết `course.test.ts`**

Khóa học giả gồm bài 1, 2 (N5), 26 (N4), 51 (N3), mỗi bài 3 mục. `entry.id` khác `unitId` (thêm đuôi `-unit`) để bắt lỗi nhầm hai mã. Lịch sử tạo bằng `replayMemory` thật.

```ts
test('counts a scheduled review or a known mark, not an undone or recognition one', …)
  // learned = {a, d}: a có lượt ôn, b bị hoàn tác, c chỉ có recognition, d đánh dấu đã biết
test('rounds down and shows 100 only when complete', …)
  // 2/3 -> 66; 999/1000 -> 99; 3/3 -> 100; [] -> 0
test('starts at lesson 1, follows the newest first-learned item, ignores old-card reviews', …)
  // rỗng -> 1; học mới ở bài 26 -> 26; sau đó ôn lại thẻ bài 1 -> vẫn 26
test('keeps the chosen lesson even when another device studies elsewhere', …)
test('moves on when done, crosses lines, wraps to the first gap, ends when all done', …)
  // chọn 2 và xong 2 -> 26; xong 51, còn hở bài 1 -> 1; xong hết -> undefined
test('one bookmark survives repeated jumps and clears on return or completion', …)
  // 2 -> 26 giữ 2; 26 -> 51 vẫn giữ 2; về 2 -> hết giữ; bài 2 xong -> heldLesson() undefined
test('a fresh account jumping from an untouched lesson 1 holds nothing', …)
test('ignores a chosen or held number missing from the course', …)      // Review Focus 4
test('marks and unmarks a lesson without losing tags or deck', …)
test('rejects a malformed course and drops ids missing from the pack', …)
  // undefined, {}, lessons rỗng, n trùng, level lạ, items không phải chuỗi -> undefined
```

- [ ] **Step 2: Viết `days.test.ts`**, giờ địa phương, mốc `now = new Date(2026, 11, 25, 10)`

```ts
test('yesterday lists the main lesson, five new words, reviewed and forgotten cards', …)
  // 7 từ mới, 1 thẻ cũ ôn hai lần và quên một lần -> fresh.length 5, reviewed 8, forgotten 1
test('a review at 23:59 is yesterday and at 00:01 is today', …)
test('a rest day names the last study day; a new account names none', …)  // Review Focus 5
  // nghỉ -> reviewed 0, lastStudied '2026-12-22'; mới tinh -> lastStudied undefined
test('new cards due again in ten minutes do not reopen the review ticket', …)  // Review Focus 1
  // 18 thẻ cũ xong, 8 thẻ mới đến hạn lại -> review {18,18}, again 8
test('splits the daily cap between words and grammar', …)
  // newCap 8 -> words.total 7, grammar.total 1; hết từ -> words 0, grammar min(8, còn lại); newCap 0 -> 0 và 0
test('today counts new items from the previous lesson after a jump', …)
  // học 3 từ bài 2 rồi nhảy sang 26 -> words {done 3, total 7}
test('finishing the cap still offers another batch', …)  // Review Focus 2
  // batch với đủ 8/8 -> { words: 8, grammar: 1 }; only 'ngu-phap' -> { words: 0, grammar: 1 }
test('tomorrow counts cards due after now and before the end of tomorrow', …)
```

- [ ] **Step 3: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web test` · Expected: FAIL, không tìm thấy `./course`, `./days`

- [ ] **Step 4: Viết `course.ts`**

"Đã học" là `unit.card !== null` với bất kỳ `sense.unitId` nào của mục, hoặc `marks[id].known`. `firstAt` là `atMs` của lượt `applied` đầu tiên. `currentLesson` tìm từ bài gốc trở đi theo số bài, hết thì vòng về đầu. `jumpTo` đặt `lesson`, `level` theo bài đích; giữ bài đang rời khi nó chưa xong, chưa có chỗ giữ còn hiệu lực, và đã được chọn hoặc có mục đã học.

- [ ] **Step 5: Viết `days.ts`**

Chỉ đếm lượt `applied`. Số thẻ là số `memoryUnitId` khác nhau. Dòng ôn: `done` là thẻ cũ đã ôn hôm nay và không còn đến hạn, `total = done + thẻ cũ đang đến hạn`; thẻ mới học hôm nay mà đến hạn lại vào `again`. Giới hạn mục mới: một chỗ cho ngữ pháp khi `newCap ≥ 2` và bài còn ngữ pháp, còn lại cho từ và kanji; hết từ thì dồn cho ngữ pháp. `batch` trả phần còn thiếu của hôm nay; phần còn thiếu bằng 0 cả hai thì trả `{ words: newCap || 8, grammar: 1 }`. Hòa số lượt ở "bài học nhiều nhất" thì lấy bài số nhỏ.

- [ ] **Step 6: Planner theo bài**

Thêm vào `planner.test.ts`: có `lesson` thì làn "mới" chỉ lấy mục trong bài, làn "ôn" không đổi; không có `lesson` thì mọi kỳ vọng cũ giữ nguyên.

- [ ] **Step 7: Chạy lại** · Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check` · Expected: PASS, 34 kiểm thử cũ vẫn qua

- [ ] **Step 8: Commit** · `git add apps/web/src && git commit -m "Tính tiến độ theo bài, bài đang học và ba ngày"`

---

### Task 3: Bộ màu, phông, tranh và menu 6 mục

**Files:**
- Create: `apps/web/src/nav.ts`, `art.tsx`, `use-study.ts`, `theme.test.ts`, `fonts/rounded-500.woff2`, `fonts/rounded-800.woff2`, `fonts/OFL.txt`
- Modify: `apps/web/src/app.css`, `App.tsx`, `App.test.tsx`, `Account.tsx`, `Community.tsx`, `Japanese.tsx`, `THIRD_PARTY_NOTICES.md`

**Interfaces:**
- Consumes: Task 2.
- Produces:

```ts
// nav.ts
export type Area = { path: string; label: string; icon: IconName; tabs: { path: string; label: string }[] }
export const areas: Area[]
export function areaOf(pathname: string): Area | undefined   // khớp tiền tố dài nhất

// art.tsx, mọi SVG đều aria-hidden
export type IconName = 'home' | 'line' | 'cards' | 'paper' | 'book' | 'me' | 'flame' | 'speaker' | 'bolt' | 'check' | 'search' | 'menu' | 'play' | 'pause'
export function Icon({ name }: { name: IconName }): JSX.Element
export function Station({ level }: { level: Level }): JSX.Element
export function Train({ level }: { level: Level }): JSX.Element
export function Cat(): JSX.Element

// use-study.ts
export type Study = {
  status: 'guest' | 'loading' | 'offline' | 'failed' | 'empty' | 'ready'
  pack?: NonNullable<Awaited<ReturnType<typeof loadPack>>>
  course?: Lesson[]; progress: Progress; lesson?: Lesson; held?: Lesson; days?: Days
  retry(): void
}
export function useStudy(account: ReturnType<typeof useAccount>, workspace: Workspace,
  daily: ReturnType<typeof useDaily>, online: boolean): Study
```

- [ ] **Step 1: Sửa và thêm kiểm thử**

`App.test.tsx`: trang `/` có `<h1>Đăng nhập để xem bài đang học</h1>`, có `href="/luyen-jlpt"`; menu chính có đúng 6 liên kết theo thứ tự `Trang chủ, Lộ trình, Ôn tập, Luyện đề, Sổ tay, Tôi`; `/ghi-chu` đánh dấu mục Sổ tay `aria-current="true"` và tab Ghi chú `aria-current="page"`; mọi đường dẫn cũ (`/`, `/hoc`, `/hoc/ky-nang`, `/on-tap`, `/kham-pha`, `/luyen-jlpt`, `/ghi-chu`, `/thong-ke`, `/ca-nhan`, `/lo-trinh`, `/bo-the`, `/lich-hoc`, `/lien-he`, `/trang-thai`, `/quyen-du-lieu`, `/dang-ky`, `/admin`) không ra "Không tìm thấy trang".

`theme.test.ts` đọc `app.css`, tách cặp `light-dark(a, b)` và tính tương phản cho cả hai nền:

```ts
test.each([['--text','--canvas'],['--text','--surface'],['--muted','--canvas'],['--muted','--surface'],
  ['--on-action','--action'],['--on-line','--n5'],['--on-line','--n4'],['--on-line','--n3'],
  ['--n5-text','--n5-tint'],['--n4-text','--n4-tint'],['--n3-text','--n3-tint']])('%s on %s is readable', …)  // >= 4.5
test('interface sources contain no emoji', …)  // quét src/*.tsx bằng /\p{Extended_Pictographic}/u
```

Kiểm thử emoji đặt `test.todo` ở bước này và bật ở Task 7, khi mọi màn đã đổi.

- [ ] **Step 2: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web test` · Expected: FAIL ở `App.test.tsx`, `theme.test.ts`

- [ ] **Step 3: Tạo phông** (đã thử: 44 KB và 46 KB, đủ dấu tiếng Việt và kana)

```bash
mkdir -p build/font apps/web/src/fonts
U='U+0020-007E,U+00A0-00FF,U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303,U+0309,U+0323,U+1EA0-1EF9,U+2013-2014,U+2018-201D,U+2022,U+2026,U+2190-2193,U+20AB,U+3000-30FF,U+FF01-FF5E'
for p in Medium:500 ExtraBold:800; do
  gh api -H 'Accept: application/vnd.github.raw' "repos/google/fonts/contents/ofl/mplusrounded1c/MPLUSRounded1c-${p%:*}.ttf?ref=ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9" > build/font/${p%:*}.ttf
  uvx --from 'fonttools[woff]' pyftsubset build/font/${p%:*}.ttf --unicodes="$U" --flavor=woff2 --layout-features='*' --output-file=apps/web/src/fonts/rounded-${p#*:}.woff2
done
```

`OFL.txt` là nguyên văn SIL Open Font License 1.1 với dòng đầu `Copyright 2016 The Rounded M+ Project Authors.` `THIRD_PARTY_NOTICES.md` thêm một mục nêu tên phông, tác giả, giấy phép và việc đã rút gọn bộ chữ.

- [ ] **Step 4: Thay biến trong `app.css`**

Giữ tên biến cũ để mọi màn đổi theo, chỉ thay giá trị:

| Biến | Sáng | Tối |
|---|---|---|
| `--canvas` | `#f3ead8` | `#1d1a20` |
| `--surface` | `#fffaf0` | `#2a2630` |
| `--wash` | `#e9dcc4` | `#231f28` |
| `--text` | `#2c211a` | `#f5ecdd` |
| `--muted` | `#6b5a4a` | `#c3b5a5` |
| `--line` | `#7d6850` | `#6d6170` |
| `--action` / `--on-action` | `#f0c24b` / `#2c211a` | như sáng |
| `--lip` (mới) | `#a87a17` | như sáng |
| `--here` (mới) | `#d8402f` | như sáng |
| `--n5`, `--n4`, `--n3`; `--on-line` | `#6aa417`, `#35a0d3`, `#ee7a22`; `#2c211a` | như sáng |
| `--n5-text` / `--n5-tint` | `#3f6a05` / `#e6efcf` | `#b5de6f` / `#2f3a24` |
| `--n4-text` / `--n4-tint` | `#0c608a` / `#d9ebf2` | `#86cdf0` / `#223745` |
| `--n3-text` / `--n3-tint` | `#a24605` / `#fbe3cd` | `#ffb27a` / `#45301f` |

`--action` thành màu vàng nên mọi chỗ đang dùng nó làm **màu chữ, viền hoặc liên kết** phải chuyển sang `--text` (liên kết gạch chân) hoặc `--focus: var(--text)`. Tìm bằng `grep -n 'var(--action)' apps/web/src/app.css` và xử lý từng dòng. Viền thẻ 2px, bo góc 14px, bỏ `--shadow` nhiều lớp; `.primary` có `box-shadow: 0 4px 0 var(--lip)` và lún 3px khi bấm. Phông: `"M PLUS Rounded 1c", "Hiragino Maru Gothic ProN", system-ui, sans-serif`, `font-display: swap`; `:lang(ja)` thêm phông này lên đầu.

- [ ] **Step 5: Viết `art.tsx`**

Lấy cảnh từ hàm `ga` và `fuji` trong bản phác, bỏ phần "Bàn học". Tàu vẽ riêng từng tuyến: N5 tàu một toa đầu tròn, N4 tàu ngoại ô hai cửa, N3 tàu nhanh mũi dài; cùng nét và cùng bảng màu. Màu cảnh thành biến CSS như bản phác. Tàu chạy vào một lần trong 1,3 giây khi mở trang hoặc đổi bài (`key` theo số bài), chỉ trong `@media (prefers-reduced-motion: no-preference)`.

- [ ] **Step 6: Viết `nav.ts` và sửa khung `App.tsx`**

| Mục | `path` | Tab |
|---|---|---|
| Trang chủ | `/` | |
| Lộ trình | `/lo-trinh` | |
| Ôn tập | `/on-tap` | Thẻ `/on-tap`, Bài tập `/hoc`, Nghe đọc nói viết `/hoc/ky-nang` |
| Luyện đề | `/luyen-jlpt` | |
| Sổ tay | `/kham-pha` | Tra cứu `/kham-pha`, Ghi chú `/ghi-chu`, Bộ thẻ `/bo-the` |
| Tôi | `/thong-ke` | Thống kê `/thong-ke`, Lịch học `/lich-hoc`, Tài khoản `/ca-nhan`, Liên hệ `/lien-he`, Trạng thái `/trang-thai` |

`/quyen-du-lieu`, `/dang-ky`, `/admin` thuộc mục Tôi. Tab nằm trong `<nav aria-label="Trong mục">` trên đầu `main`, ẩn khi đang trả lời câu hỏi hoặc ở chế độ tập trung. Bảng tìm ⌘K liệt kê mọi trang trong `areas` và tab, không trùng. Dưới 720px menu là thanh dưới 6 ô, `main` chừa khoảng trống đáy. Đổi chữ: "Cá nhân" → "Tài khoản" (gồm "Về Tài khoản", "Vào Tài khoản"), "Về Hôm nay" → "Về trang chủ", "Về Khám phá" → "Về Tra cứu". Icon thay 🔥 ở đầu trang, 🎉 ở thông báo và 🔥 trong `Japanese.tsx`.

- [ ] **Step 7: Viết `use-study.ts`, gọi một lần trong `WorkspaceShell`**

Tải học liệu khi đăng nhập và có mạng, giữ bản đã tải khi mất mạng, bỏ kết quả của tài khoản cũ, `retry` tải lại. Chưa có `daily.memory` thì vẫn là `loading`. Tính `course`, `progress`, `days` bằng `useMemo`. `status` là `ready` kể cả khi gói không có `course`.

- [ ] **Step 8: Chạy lại** · Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check && pnpm lint && pnpm --filter @htn/web build` · Expected: PASS; `dist/assets` có hai tệp `.woff2`

- [ ] **Step 9: Xem bằng mắt.** `pnpm --filter @htn/web dev`, mở `/components`, `/thong-ke`, `/trang-thai` ở nền sáng và tối, 360px và 1280px. Phông tròn phải hiện ở dấu tiếng Việt.

- [ ] **Step 10: Commit** · `git add apps/web THIRD_PARTY_NOTICES.md && git commit -m "Bộ màu giấy, phông tròn, tranh sân ga và menu 6 mục"`

---

### Task 4: Trang chủ Sân ga

**Files:**
- Create: `apps/web/src/Home.tsx`, `Home.test.tsx`, `SessionPanel.tsx`
- Modify: `App.tsx`, `EvaluationScreen.tsx`, `app.css`
- Delete: `apps/web/src/Today.tsx`

**Interfaces:**
- Consumes: `Study`, `Days`, `jumpTo`, `percent`, `Station`, `Icon`.
- Produces: `Home({ study, workspace }: { study: Study; workspace: Workspace })`; `SessionPanel({ study, workspace, daily, online })` (Task 6 đặt vào Ôn tập); `EvaluationScreen` nhận thêm `study` và `daily`.

- [ ] **Step 1: Viết `Home.test.tsx`** bằng `renderToStaticMarkup`, `Study` dựng tay

```ts
test('names the lesson, neighbours and both actions', …)
  // "Bạn đang ở N5, bài 14", <h1>Nhờ vả</h1>, "Bài 13", "Bài 15",
  // href="/on-tap?bai=14" chữ "Học tiếp bài 14", href="/lo-trinh" chữ "Đổi bài khác"
test('first and last lesson have one neighbour', …)
test('shows the held place only when there is one', …)      // "Đang giữ chỗ ở N5 bài 14", nút "Quay lại bài 14"
test('three tickets show counts and links', …)
  // "Ôn thẻ đến hạn" 18/18 -> /on-tap?the=15; "Từ mới" 0/7 -> /on-tap?bai=14&loai=tu;
  // "Ngữ pháp" 0/1 -> /on-tap?bai=14&loai=ngu-phap; ngày mai có chữ "dự kiến"
test('cards due again appear on their own line', …)         // "8 thẻ vừa học cần xem lại"
test('rest day and brand-new account read differently', …)  // "Hôm qua nghỉ" + ngày; "Chưa có lượt học nào"
test('guest, loading, offline, failed, empty, undivided and finished states', …)
  // guest: "Đăng nhập" + "Luyện đề"; offline: "Chưa tải được bài. Kết nối lại để học."; failed: nút "Tải lại";
  // empty: "Chưa phát hành học liệu"; ready thiếu course: "Học liệu chưa chia bài" + /on-tap;
  // course xong hết: "Bạn đã đi hết ba tuyến"
test('has exactly one primary action', …)                   // đếm class="primary" === 1
```

- [ ] **Step 2: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web exec vitest run src/Home.test.tsx` · Expected: FAIL

- [ ] **Step 3: Viết `Home.tsx`**

Thứ tự DOM: cảnh và bảng tên ga, dải giữ chỗ, dòng bài làm dở (bản nháp mới nhất chưa xong, nếu có), ba vé, tiến độ ba tuyến. Không thêm lời chào. Vé Hôm qua ghi bài, tối đa 5 từ, số thẻ đã ôn, số thẻ quên. Ô tích là hình có chữ ẩn "Xong" hoặc "Chưa xong". Nghe là dòng chữ có liên kết `/hoc/ky-nang?ky-nang=nghe`, không có ô tích. Mỗi tuyến là liên kết `/lo-trinh?tuyen=N4` kèm `<progress>` có nhãn. Giới hạn mới bằng 0 thì ghi "Chế độ Kỳ nghỉ không thêm mục mới" theo tên chế độ thật. Khi tải, khung cảnh và ba vé giữ đúng chiều cao cuối. Ở 1280×800, bảng ga và cả ba vé nằm trong màn đầu; ở 360×740, bảng ga và nút chính nằm trong màn đầu.

- [ ] **Step 4: Tách `SessionPanel.tsx`**

Chuyển nguyên phần "Kế hoạch hôm nay" từ `Today.tsx`: mục tiêu phút, bắt đầu và tiếp tục kế hoạch, phiên nhanh, chế độ có xác nhận, hai ô giới hạn, cảnh báo quá tải. Giữ mọi nhãn và chữ trạng thái vì kiểm thử trình duyệt bám vào. Bỏ kéo thả. Dùng `study.pack` thay cho lần tải riêng, truyền `lesson: new Set(study.lesson?.items)` vào `buildPlan` khi có bài. Task này đặt tạm ở đầu `/hoc` khi không có bản nháp đang mở; Task 6 chuyển sang `/on-tap`.

- [ ] **Step 5: Chuyển điểm yếu sang Thống kê.** Mục "Cần luyện thêm": tối đa 3 mục, hiện chữ Nhật và nghĩa thay mã. Xóa `Today.tsx`. Giữ trường `panels` trong `WorkspaceState` để dữ liệu và bản sao lưu cũ vẫn đọc được.

- [ ] **Step 6: Chạy lại** · Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check` · Expected: PASS

- [ ] **Step 7: Commit** · `git add -A apps/web && git commit -m "Trang chủ Sân ga với hôm qua, hôm nay, ngày mai"`

---

### Task 5: Lộ trình, chi tiết bài và nhảy bài

**Files:**
- Create: `apps/web/src/Roadmap.tsx`, `Roadmap.test.tsx`, `apps/web/e2e/course-fixture.ts`, `apps/web/e2e/roadmap.pw.ts`
- Modify: `App.tsx` (tuyến `/lo-trinh`, `/lo-trinh/:n`), `curriculum-model.ts`, `app.css`, `e2e/local-fixture.ts`
- Delete: `apps/web/src/Curriculum.tsx`

**Interfaces:**
- Consumes: `Study`, `percent`, `jumpTo`, `markLesson`, `Train`; `kana`, `levels` từ `curriculum-model.ts`.
- Produces: `Roadmap({ study, workspace })`, `LessonScreen({ study, workspace })`; đường `/on-tap?kiem-tra=N` cho Task 6; `connectCourse(page: Page, options?: { course?: boolean }): Promise<void>` và `openSection(page: Page, name: string): Promise<void>` cho kiểm thử trình duyệt.

- [ ] **Step 1: Viết `Roadmap.test.tsx`**

```ts
test('shows three lines and marks done, current and untouched lessons in words', …)
  // tên truy cập: "Bài 13, Điều mình muốn, đã xong", "Bài 14, Nhờ vả, đang học, 56%", "Bài 15, …, chưa học"
test('groups N3 by ten', …)                          // 6 nhóm: "Bài 51–60" … "Bài 101–110"
test('lesson 0 is the kana chart and carries no percentage', …)
test('lesson page lists words, kanji and grammar with learned marks', …)
test('lesson page offers study, known and quick check', …)
  // "Học bài này", "Tôi đã biết bài này" hoặc "Bỏ đánh dấu đã biết", "Kiểm tra nhanh 10 câu"
test('an unknown lesson number links back to the roadmap', …)   // /lo-trinh/999, /lo-trinh/abc
```

- [ ] **Step 2: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web exec vitest run src/Roadmap.test.tsx` · Expected: FAIL

- [ ] **Step 3: Viết `Roadmap.tsx`**

Tuyến đang xem ở `?tuyen=N5|N4|N3`, mặc định là cấp của bài đang học. Không bài nào bị khóa. Ô bài hiện số, tên, trạng thái bằng chữ và vòng phần trăm khi học dở. "Học bài này" gọi `workspace.update(s => jumpTo(…))`, chờ lưu xong mới mở `/on-tap?bai=N`; lưu lỗi thì ở lại trang và báo "Chưa lưu được. Thử lại." "Tôi đã biết bài này" hỏi xác nhận trong trang, nêu số mục sẽ đánh dấu. Mỗi mục mở `/kham-pha/:id`. Cuối trang gợi ý bài đọc, bài nghe theo cấp. Chi tiết bài phải đủ thông tin khi mất mạng nếu học liệu đã tải.

- [ ] **Step 4: Dọn mã cũ.** `curriculum-model.ts` chỉ giữ `levels`, `Level`, `kana`; xóa `paths`, `Path`, `curriculumEntries`, `fixtureMappings`. Không đọc `completedUnits`, `skippedUnits` nữa nhưng giữ kiểu dữ liệu.

- [ ] **Step 5: Viết `course-fixture.ts`**

Dựa trên `connectFixture` và `fixturePack` trong `local-preview/p14-release.ts`. Trả `null` cho `/content`, trả manifest v2 có `course` cho `/content-v2`, trả `{ body }` cho `/content-v2/1/pack/pack-1`, chặn `/sync/**`. Học liệu giả 5 bài: 13, 14, 15, 26, 51, mỗi bài 20 từ, 2 kanji, 1 ngữ pháp, chữ dạng `例14-3`. `options.course === false` bỏ khóa `course`. Không dùng cơ sở dữ liệu. `openSection` biết tab nào nằm trong mục nào, bấm mục rồi bấm tab; `openOwnerSection` gọi nó.

- [ ] **Step 6: Viết `roadmap.pw.ts`**

```ts
for (const [width, height] of [[360, 740], [390, 844], [1280, 800]])
  for (const colorScheme of ['light', 'dark'] as const)
    test(`jumps N5 14 → N4 26 → back at ${width}px ${colorScheme}`, …)
```

Luồng: mở bài 14, "Học bài này", về trang chủ thấy "bài 14"; Đổi bài khác → N4 → bài 26 → Học bài này (4 lần bấm); trang chủ thấy "bài 26" và "Đang giữ chỗ ở N5 bài 14"; Quay lại; dải giữ chỗ mất. Ở mỗi màn: `scrollWidth - innerWidth === 0`, mọi `button` và liên kết trong menu cao ≥ 44px, chụp ảnh vào `info.outputPath`. Thêm: một ca chỉ dùng bàn phím ở 1280px; một ca `course: false` thấy "Học liệu chưa chia bài" và Ôn thẻ vẫn mở; một ca `reducedMotion: 'reduce'` không có phần tử nào đang chạy hoạt ảnh (`document.getAnimations().length === 0`).

- [ ] **Step 7: Chạy** (không cần Docker)

Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check && pnpm --filter @htn/web exec playwright test roadmap` · Expected: PASS. Mở ảnh chụp và so với bản phác.

- [ ] **Step 8: Commit** · `git add -A apps/web && git commit -m "Lộ trình ba tuyến, chi tiết bài và nhảy bài"`

---

### Task 6: Ôn tập, từ mới của bài và kiểm tra nhanh

**Files:**
- Modify: `apps/web/src/Flashcards.tsx`, `MemoryScreen.tsx`, `App.tsx`, `ExerciseScreen.tsx`, `app.css`, `e2e/roadmap.pw.ts`
- Create: `apps/web/src/pick-cards.ts`, `pick-cards.test.ts`

**Interfaces:**
- Consumes: `Study`, `batch`, `markLesson`, `SessionPanel`.
- Produces:

```ts
// pick-cards.ts
export type Pick =
  | { kind: 'due'; limit: number; fill?: Level }   // fill chỉ dùng khi học liệu chưa chia bài
  | { kind: 'lesson'; lesson: Lesson; words: number; grammar: number }
  | { kind: 'check'; lesson: Lesson }
export function pickCards(entries: ContentEntry[], units: MemoryProjection['units'], marks: WorkspaceState['marks'],
  pick: Pick, now: Date, random?: () => number): { entry: ContentEntry; sense: ContentSense }[]
// Flashcards.tsx
export function Flashcards({ account, study, pick, onKnown }: { account: Account; study: Study; pick: Pick; onKnown(lesson: Lesson): Promise<void> })
```

- [ ] **Step 1: Viết `pick-cards.test.ts`**

```ts
test('due cards come from every level, oldest first, and include known items', …)
test('without a course it fills with new cards of the level, skipping known ones', …)
test('a lesson session keeps lesson order and skips learned and known items', …)   // Review Focus 3
  // chấm xong 3 mục, gọi lại -> bắt đầu từ mục thứ 4
test('lesson session respects separate word and grammar counts', …)   // 7 và 1 -> 8 thẻ, thẻ cuối là ngữ pháp
test('quick check draws ten distinct items of that lesson only', …)   // random cố định; gồm cả mục đã học
```

- [ ] **Step 2: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web exec vitest run src/pick-cards.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `pick-cards.ts` và nối vào `Flashcards`**

`Flashcards` dùng `study.pack`, không tự tải. Chốt danh sách thẻ lúc mở phiên: lượt chấm làm `study` đổi nhưng thẻ đang học không được đổi. Giữ nguyên cách ghi lượt ôn (`mode: 'recall'`, `outcome`, `rating`, `eventId` dùng lại khi thử lại), phím tắt, vuốt và phát âm. Dòng "Để sau" quay về nơi đã mở.

- [ ] **Step 4: Đường dẫn trong `/on-tap`**

`?the=5|15` ôn thẻ đến hạn; `?bai=N` lấy số lượng từ `batch(days.today, newCap)`; thêm `&loai=tu|ngu-phap` để lọc; `?kiem-tra=N` là kiểm tra nhanh. Số bài lạ thì báo "Không có bài này" và dẫn về Lộ trình. Màn hoàn thành: có `Cat`, số thẻ, tỉ lệ nhớ, chuỗi ngày bằng `Icon`; nút chính là "Học tiếp" khi bài còn mục mới, ngược lại "Về trang chủ". Hết thẻ đến hạn thì ghi "Hết thẻ đến hạn" và dẫn tới từ mới của bài.

- [ ] **Step 5: Kiểm tra nhanh.** Tự chấm bằng thẻ lật: rating ≥ 2 là nhớ. Đủ 10 thẻ và nhớ ≥ 8 thì hỏi "Bạn nhớ 8/10. Đánh dấu cả bài 14 là đã biết?" với hai nút "Đánh dấu đã biết" và "Để tôi học bài này". Dưới 8 thì chỉ hiện kết quả. Bỏ giữa chừng thì không hỏi. Lưu dấu lỗi thì báo và cho bấm lại.

- [ ] **Step 6: Làm lại `/on-tap`**

Từ trên xuống: ba lựa chọn (Ôn thẻ đến hạn, Từ mới của bài, Ôn nhanh 5 thẻ), `SessionPanel` chuyển từ `/hoc`, "Cần chú ý", Lịch ghi nhớ thu gọn. "Cần chú ý" chỉ gồm mục có `evidence.rehabilitation`, tiêu đề là chữ Nhật và nghĩa, giữ Luyện ngay và Luyện sau. "Xem tất cả lịch sử" trong `<details>` liệt kê mọi mục với bốn mức và từng lượt như cũ; mục không còn trong học liệu mới hiện mã. Giữ các chữ `Đến hạn … · N lượt đã tính`, `Hoàn tác lượt ôn mới nhất`, `Đồng bộ lịch sử` vì kiểm thử bám vào. `/hoc` thêm câu "Phần trăm bài tăng khi học thẻ. Bài tập trắc nghiệm là phần luyện thêm."

- [ ] **Step 7: Thêm ca trình duyệt vào `roadmap.pw.ts`**

Học 3 từ bài 14 (Space rồi 3), tải lại trang và đăng nhập lại: trang chủ "Từ mới 3/7", bài 14 trên 0%. Kiểm tra nhanh trả lời 8 đúng 2 sai: hiện câu hỏi, đồng ý thì bài thành "đã xong", trang chủ chuyển sang bài 15. Đọc `htn-review-sync` thấy 10 lượt `recall`.

- [ ] **Step 8: Chạy lại** · Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check && pnpm --filter @htn/web exec playwright test roadmap flashcards` · Expected: PASS, `flashcards.pw.ts` qua mà không sửa các kỳ vọng về rating

- [ ] **Step 9: Commit** · `git add -A apps/web && git commit -m "Ôn tập theo bài, kiểm tra nhanh và danh sách dễ đọc"`

---

### Task 7: Luyện đề, Bài tập, Sổ tay và Tôi

**Files:**
- Modify: `JLPTScreen.tsx`, `ExerciseScreen.tsx`, `Skills.tsx`, `ReaderSkills.tsx`, `ListeningSkills.tsx`, `RoleplaySkills.tsx`, `Postcard.tsx`, `Knowledge.tsx`, `NotebookScreen.tsx`, `DeckScreen.tsx`, `EvaluationScreen.tsx`, `StudyCalendar.tsx`, `Account.tsx`, `Community.tsx`, `Daily.tsx`, `app.css`, `theme.test.ts`, `e2e/roadmap.pw.ts` (các tệp `.tsx` trong `apps/web/src/`)

**Interfaces:**
- Consumes: biến màu, `Icon`, `Train`, `Cat`, `connectCourse`. Không tạo giao diện mới cho task khác.

- [ ] **Step 1: Bật kiểm thử emoji** (đổi `test.todo` thành `test`) và thêm ca `every screen fits and has at most one primary action` vào `roadmap.pw.ts`: duyệt `/`, `/lo-trinh`, `/lo-trinh/14`, `/on-tap`, `/hoc`, `/hoc/ky-nang`, `/luyen-jlpt`, `/kham-pha`, `/ghi-chu`, `/bo-the`, `/thong-ke`, `/lich-hoc`, `/ca-nhan`, `/lien-he`, `/trang-thai` ở 360px và 1280px, sáng và tối. Mỗi trang: không tràn ngang, không lỗi console, `.primary` nhìn thấy ≤ 1, đúng một `h1`, chụp ảnh.

- [ ] **Step 2: Chạy, thấy lỗi** · Run: `pnpm --filter @htn/web test; pnpm --filter @htn/web exec playwright test roadmap` · Expected: FAIL ở emoji và số nút chính

- [ ] **Step 3: Sửa từng nhóm màn.** Chỉ đổi trình bày, không đổi logic hay nhãn trường nhập:
  - Luyện đề: ba tuyến như Lộ trình, mỗi đề là một vé có cấp, thời gian, kết quả gần nhất.
  - Bài tập và Nghe đọc nói viết: bỏ ⚡ và 🔥, combo ghi chữ "Đúng liền 5".
  - `Postcard.tsx`: thay ký tự ▶ bằng `Icon` `play` và `pause`, giữ nhãn cho trình đọc màn hình.
  - Sổ tay: danh sách trái, nội dung phải trên máy tính; một cột trên điện thoại.
  - Tôi: Thống kê thêm phần trăm ba tuyến; Tài khoản gom giao diện, cách chấm thẻ và mục tiêu ngày vào "Cài đặt".
  - Màn trống dùng `Cat` và một câu chỉ việc tiếp theo.
  - `Confetti` thành mẩu vé giấy bốn màu của bộ, vẫn tắt khi giảm chuyển động.

- [ ] **Step 4: Xem toàn bộ ảnh chụp.** Đối chiếu mục "Để không bị nhựa hay AI" của spec. Sửa rồi chụp lại màn nào còn lệch kiểu.

- [ ] **Step 5: Chạy lại** · Run: `pnpm --filter @htn/web test && pnpm --filter @htn/web check && pnpm lint && pnpm --filter @htn/web exec playwright test roadmap flashcards` · Expected: PASS

- [ ] **Step 6: Commit** · `git add -A apps/web && git commit -m "Đồng bộ giao diện Luyện đề, Sổ tay và Tôi"`

---

### Task 8: Kiểm thử toàn bộ và đưa lên

**Files:**
- Modify: `apps/web/e2e/{planning,workspace,p12,p13,skills,guest-draft}.pw.ts`, `worker-sync.browser.ts`, `catalog.browser.ts`, `p15-owner.mjs` nếu có tên menu cũ, `docs/operations.md`, `README.md` nếu mô tả menu

- [ ] **Step 1: Cập nhật kiểm thử trình duyệt cũ**

Thay lượt bấm menu cũ bằng `openSection`: Hôm nay → Trang chủ, Học → Bài tập, Khám phá → Tra cứu, Cá nhân → Tài khoản, Luyện JLPT → Luyện đề. Phần kế hoạch và phiên nhanh giờ mở từ Ôn tập. Danh sách lịch sử giờ nằm trong "Xem tất cả lịch sử". Viết lại E03 của `planning.pw.ts` thành: dấu "Đã biết" còn sau khi đăng nhập lại, bảng chữ mở được, `?buoi=diagnostic` và `?buoi=lesson` cũ vẫn chạy. Bỏ phần kéo thả ở `workspace.pw.ts:287-292`. Không nới kỳ vọng nào về lượt ôn, đồng bộ, hoàn tác, bản nháp.

- [ ] **Step 2: Chạy toàn bộ.** Cần Docker đang chạy và Xcode.

Run: `pnpm verify` · Expected: thoát mã 0. Bước này gồm `release_local.py --test`, tức là manifest thật có `course` đi qua API, cơ sở dữ liệu và ứng dụng iPhone. Ca iPhone đọc học liệu phải qua mà không sửa `apps/ios`.

- [ ] **Step 3: Dùng thử với học liệu thật trên máy.** Run: `python3 -Bu scripts/release_local.py --serve`. Kiểm tra trang chủ, bài 14, bài 26, bài 80, một phiên từ mới, một kiểm tra nhanh. Gửi ảnh cho chủ dự án.

- [ ] **Step 4: Commit** · `git add -A apps/web docs README.md && git commit -m "Cập nhật kiểm thử theo menu và lộ trình mới"`

- [ ] **Step 5: DỪNG, xin phép.** Báo kết quả kiểm thử, phần chưa kiểm được và hỏi rõ hai việc: đưa web lên hệ thống thật, gộp nhánh vào `main`. Chỉ làm việc được đồng ý.

- [ ] **Step 6: Sau khi được đồng ý.** `pnpm backup`, rồi `pnpm restore:check <đường dẫn bản sao lưu vừa in ra>`. Cả hai phải đạt mới chạy `pnpm deploy:staging`. Web mới chạy được với học liệu cũ nên thứ tự này an toàn: trong lúc chờ, trang chủ báo "Học liệu chưa chia bài".

- [ ] **Step 7: Phát hành học liệu.** Xem số bản đang chạy ở Quản trị, xuất với số kế tiếp: `python3 -Bu scripts/release_local.py --export <số bản hiện tại + 1>`. Chủ dự án tự đăng nhập quản trị, vào Duyệt học liệu, chọn tệp trong `build/` và phát hành.

- [ ] **Step 8: Kiểm tra sau khi đưa lên.** Chủ dự án mở app thật: số lượt ôn, thẻ đến hạn và chuỗi ngày bằng trước khi đổi; bài đang học hợp lý. Có lỗi học liệu thì quay lại bản trước trong Quản trị; có lỗi web thì triển khai lại commit trước đó. Cả hai đều không đụng lịch sử ôn.
