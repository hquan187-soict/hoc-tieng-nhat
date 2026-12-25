# Kế hoạch: Sân ga trên iPhone và đồng bộ bài học

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** iPhone có Sân ga, lộ trình 110 bài và phiên học theo bài chạy ngoại tuyến; bài đang học và dấu "đã biết" đồng bộ giữa iPhone và web.

**Architecture:** Máy chủ thêm một bảng giữ giá trị mới nhất của từng mục, đọc ghi qua một hàm. Web và iPhone đều ghi trên máy trước, xếp vào hàng chờ rồi trao đổi với hàm đó. Quy tắc bài học của web được viết lại bằng Swift trong `HTNCore`, hai bên chạy chung một tệp tình huống. Màn hình SwiftUI chỉ hiển thị kết quả mà lõi đã tính.

**Tech Stack:** PostgreSQL (Supabase, pgTAP), Hono, React 19, idb, Vitest, Playwright, Swift 6, SwiftUI, Swift Testing, XCTest.

**Spec:** [2026-12-25-iphone-san-ga-design.md](../specs/2026-12-25-iphone-san-ga-design.md), dựa trên [bản web](../specs/2026-12-25-lo-trinh-san-ga-design.md).

## Global Constraints

- iOS 17 trở lên. Không thêm thư viện ở bất cứ đâu.
- Không đổi lịch FSRS, mã mục, `review_event`, `sync/push`, `sync/pull`, `sync/snapshot`, mã ứng dụng `dev.hoctiengnhat.app`.
- Chỉ chạy trên máy. Không chạy `pnpm deploy:staging`, không kết nối `htn-staging`, không cài lên iPhone thật trong các task này.
- Dữ liệu mới trên iPhone là phần thêm tùy chọn. Dữ liệu cũ phải đọc được.
- Số mục mới mỗi ngày trên iPhone: 8. Tương phản chữ 4,5:1. Vùng bấm 44pt. Không emoji. Mỗi màn một nút vàng. Đỏ `#d8402f` chỉ cho "bạn đang ở đây" và mức Quên.
- Chữ giao diện nói "đã học", không nói "đã thuộc". Phần trăm làm tròn xuống.
- Commit tiếng Việt không dấu, một dòng, không mô tả, không dòng đồng tác giả.
- `verify` cần `rg`. Nếu máy chưa có thì thêm một shim `grep -E` vào `PATH` khi chạy, không sửa script.

## Review Focus

1. Đồng hồ máy chạy chậm, vừa nhận giá trị mới từ máy kia rồi người học đổi tiếp: thay đổi sau cùng của người học phải thắng. (Task 3, Task 6)
2. Máy chủ chưa có đường `sync/course` hoặc trả lỗi: lượt ôn vẫn đồng bộ và báo thành công như thường. (Task 6)
3. Cập nhật ứng dụng khi đang có phiên dở và gói học liệu cũ chưa chia bài: làm tiếp được phiên, rồi tải được bản mới. (Task 8)
4. Mở ứng dụng qua nửa đêm: vé Hôm nay chuyển ngày mà không cần khởi động lại. (Task 8)
5. Cỡ chữ lớn nhất ở màn hẹp 375pt: nút học và các dòng việc vẫn đọc và bấm được. (Task 8)

---

### Task 1: Bảng đồng bộ và công cụ sao lưu

**Files:**
- Create: `supabase/migrations/20261225000100_course_choice.sql`, `supabase/tests/course_choice.test.sql`
- Modify: `scripts/check_p15_joint.py`, `scripts/p15/backup.py`, `scripts/p15/test_backup.py`

**Interfaces — Produces:**
- Bảng `htn_private.course_choice(owner_id uuid, key text, value jsonb, at bigint, revision bigint)`, khóa chính `(owner_id, key)`, duy nhất `(owner_id, revision)`, xóa theo `auth.users`.
- `public.htn_course_exchange(p_cursor bigint, p_changes jsonb) RETURNS jsonb` trả `{"cursor": n, "more": bool, "changes": [{"key","value","at"}]}`.
- `htn_data_export()` có thêm khóa `course`.

**Quy tắc của hàm** (khuôn quyền, khóa tuần tự và `REVOKE/GRANT` theo `htn_notebook_exchange`):
- Tối đa 200 thay đổi mỗi lần, trả tối đa 500 dòng có `revision > p_cursor` theo thứ tự `revision`. `cursor` là `revision` cuối cùng đã trả, hoặc `p_cursor` nếu không có dòng nào. `more` là còn dòng phía sau.
- `p_cursor` lớn hơn `revision` lớn nhất (máy chủ vừa khôi phục từ bản cũ) thì đọc lại từ 0.
- `key = 'place'`: `value` là đúng hai khóa `lesson` (số nguyên 1–9999) và `held` (số như trên hoặc `null`). `key` dạng `known:<mã>` với mã khớp `^[a-z0-9][a-z0-9-]{0,99}$`: `value` là boolean. Còn lại báo `invalid_parameter_value`.
- `at` là số nguyên 1 tới 15 chữ số. `at` lớn hơn giờ máy chủ quá 300000 ms thì thay bằng giờ máy chủ.
- Chỉ ghi khi `at` mới lớn hơn `at` đang có. Mỗi lần ghi lấy `revision` = lớn nhất của tài khoản + 1.

- [ ] **Step 1: Viết test SQL** `course_choice.test.sql` theo khuôn `notebook.test.sql` (hai tài khoản, đổi `request.jwt.claims`). Các khẳng định:
  - `anon` không có quyền gọi hàm, `authenticated` không có quyền trên bảng.
  - Gửi `[{"key":"place","value":{"lesson":14,"held":null},"at":1000},{"key":"known:n5-a","value":true,"at":1000}]` với cursor 0 trả `cursor` 2, `more` false, hai thay đổi.
  - Gửi lại y hệt với cursor 2 trả `changes` rỗng và `cursor` 2.
  - `at` 999 không đổi giá trị; `at` 1000 giá trị khác không đổi giá trị; `at` 1001 đổi giá trị và tăng `revision`.
  - `at` = giờ máy chủ + 1 ngày được lưu với `at` không quá giờ máy chủ + 1 giây.
  - Cursor 99 trả lại toàn bộ từ đầu.
  - Lỗi `22023` với: khóa lạ `tags:x`, `place` thiếu `held`, `lesson` 0, `known:` có giá trị chuỗi, 201 thay đổi, phần tử không phải đối tượng.
  - 501 dòng thì lần đầu trả 500 và `more` true, lần hai trả 1 và `more` false (chèn sẵn bằng `generate_series` trước khi đổi vai).
  - Tài khoản B không thấy dòng của A. Tài khoản bị khóa (`locked_at`) nhận `42501`.
  - `htn_data_export()->'course'` có đúng các dòng của người gọi.
- [ ] **Step 2: Viết test sao lưu** trong `test_backup.py`:
  - `test_server_without_course_choice`: sau `prepare` và `populate`, `DROP TABLE htn_private.course_choice CASCADE`, rồi `check(backup(...))` phải qua.
  - `roundtrip` có sẵn phải sao lưu và khôi phục được dòng mới, do `populate` thêm một lần gọi `htn_course_exchange`.
- [ ] **Step 3: Chạy để thấy hỏng.** Chạy phần dựng Supabase tạm trong `scripts/verify.sh` với `test db`, và `python3 -B scripts/p15/test_backup.py`. Expected: FAIL vì chưa có `htn_course_exchange` và `course_choice`.
- [ ] **Step 4: Viết migration** theo quy tắc trên. `htn_data_export` thay bằng `CREATE OR REPLACE`, giữ nguyên các khóa cũ, thêm `course` gồm `key`, `value`, `at` xếp theo `key`.
- [ ] **Step 5: Sửa công cụ sao lưu.**
  - `SCOPE['htn_private.course_choice'] = 'revision'`. `check_links` đổi 6 thành 7, dòng in đổi `6/6` thành `7/7`.
  - `backup()` hỏi `to_regclass` trước và bỏ `course_choice` khỏi câu đọc khi máy chủ chưa có bảng. Chỉ bảng này được phép thiếu.
  - `marks(rows)` tính trên các bảng có trong `rows`. `check()` chấp nhận tập bảng đủ, hoặc đủ trừ `course_choice`, và chỉ chèn bảng có trong bản sao lưu.
- [ ] **Step 6: Chạy lại** hai lệnh ở Step 3 và `python3 -B scripts/check_p15_joint.py`. Expected: PASS, dòng cuối ghi `7/7 tables`.
- [ ] **Step 7: Commit** `git commit -m "Them bang dong bo bai hoc"`

### Task 2: Đường API

**Files:**
- Modify: `apps/api/src/sync.ts`, `apps/api/src/sync.test.ts`, `docs/api-contract.yaml`, `packages/contracts/src/generated.ts` (sinh bằng lệnh), `scripts/check_p09_restore_http.py`

**Interfaces:**
- Consumes: `htn_course_exchange` (Task 1).
- Produces: `POST /api/v1/sync/course`, thân `{cursor, changes}`, trả nguyên kết quả của hàm. Lỗi 400, 401, 403, 413, 503 như `sync/notebook`.

- [ ] **Step 1: Viết test** `course exchange is authenticated and passes only a cursor and changes` theo khuôn test notebook. Khẳng định: không có `Authorization` thì 401; thừa khóa `ownerId`, cursor âm, `changes` không phải mảng, 201 thay đổi đều 400 và không gọi `fetch`; lời gọi đúng trả 200, `Cache-Control: no-store`, thân gửi đi là `{ p_cursor: 0, p_changes: [] }`; thân trên 65536 byte trả 413.
- [ ] **Step 2:** Run `pnpm --filter @htn/api test`. Expected: FAIL, nhận 404.
- [ ] **Step 3: Thêm route** cạnh `/notebook`, `bodyLimit` 65536, thêm tên hàm vào `SyncRPC`.
- [ ] **Step 4: Ghi hợp đồng** đường mới và lược đồ `CourseChange` vào `api-contract.yaml`, rồi `pnpm --filter @htn/contracts generate`.
- [ ] **Step 5: Máy chủ thử trên loopback** trong `check_p09_restore_http.py` chuyển tiếp `htn_course_exchange` khi `web=True`: `public.htn_course_exchange((p->>'p_cursor')::bigint, p->'p_changes')`.
- [ ] **Step 6:** Run `pnpm --filter @htn/api test && pnpm check`. Expected: PASS.
- [ ] **Step 7: Commit** `git commit -m "Them duong API dong bo bai hoc"`

### Task 3: Đồng bộ trên web

**Files:**
- Create: `apps/web/src/course-sync.ts`, `apps/web/src/course-sync.test.ts`, `apps/web/src/use-course-sync.ts`
- Modify: `apps/web/src/workspace.ts`, `apps/web/src/course.ts`, `apps/web/src/course.test.ts`, `apps/web/src/App.tsx`, `apps/web/src/account-archive.ts`, `apps/web/e2e/worker-sync.browser.ts`

**Interfaces:**
- Consumes: `POST sync/course` (Task 2), `accountRequest`.
- Produces:

```ts
export type CourseChange = { key: string; value: boolean | { lesson: number; held: number | null }; at: number }
export type CoursePage = { cursor: number; more: boolean; changes: CourseChange[] }
export type CourseSync = { cursor: number; at: Record<string, number>; pending: Record<string, CourseChange> }
// WorkspaceState thêm: courseSync?: CourseSync
export function recordCourse(prior: WorkspaceState, next: WorkspaceState, now: number): WorkspaceState
export function courseBatch(state: WorkspaceState): { cursor: number; changes: CourseChange[] }   // tối đa 200, theo at rồi key
export function applyCourse(state: WorkspaceState, page: CoursePage, sent: CourseChange[]): WorkspaceState
export function readCoursePage(value: unknown): CoursePage   // ném lỗi nếu sai dạng
export function useCourseSync(owner: OwnerSession | undefined, workspace: Workspace, online: boolean): void
```

**Quy tắc:**
- `writeWorkspace` bọc kết quả bằng `recordCourse(prior, next, Date.now())`. Hàm này so `lesson`/`heldLesson` và `Boolean(marks[id]?.known)`, thêm mục khác nhau vào `pending`. Nếu `next.courseSync !== prior.courseSync` thì trả nguyên `next`, vì thay đổi đó đã tự ghi phần đồng bộ.
- Giờ của thay đổi là `Math.max(now, (at[key] ?? 0) + 1)`.
- Lần ghi hoặc đồng bộ đầu tiên khi `courseSync` chưa có: đưa dấu `known: true` và bài đã chọn sẵn có vào `pending` với `at = 1`, rồi mới tính thay đổi mới.
- `pinLesson` ghi `pending.place` với `at = 1` nếu `at.place` chưa có.
- `applyCourse`: bỏ khỏi `pending` những mục giống hệt mục đã gửi, rồi với từng thay đổi nhận về, giữ bản trên máy nếu `pending[key].at > change.at`, ngược lại ghi giá trị và bỏ `pending`. Không đụng `tags`, `deck`, `level`.
- `useCourseSync` chạy khi có `owner`, workspace sẵn sàng và có mạng: lúc mở, khi `pending` đổi, khi `online` lại, khi `visibilitychange` sang hiện. Mỗi lần chỉ một lượt chạy, đọc trạng thái mới nhất bằng `readWorkspace`, lặp tới khi hết `pending` và `more` false. Lỗi thì im lặng chờ lần kích hoạt sau.

- [ ] **Step 1: Viết test** trong `course-sync.test.ts`:
  - Đổi bài ghi một thay đổi `place`, `held` là `null` khi không giữ chỗ. Đánh dấu bài 3 mục ghi 3 thay đổi. Đổi nhãn không ghi gì.
  - Trạng thái cũ có dấu và bài đã chọn được gửi với `at` 1; thay đổi mới cùng lúc có `at` là `now`.
  - Đồng hồ chậm: `at.place` là 5000, `now` là 100 thì thay đổi có `at` 5001.
  - Nhận giá trị mới hơn thì ghi đè; nhận giá trị cũ hơn mục đang chờ thì giữ mục đang chờ.
  - Người học đổi lại trong lúc đang gửi: sau `applyCourse` mục mới vẫn chờ.
  - Bỏ đánh dấu từ máy khác giữ nguyên `tags` và `deck`.
  - 201 mục chờ thì lô đầu có 200.
  - `readCoursePage` ném lỗi với `changes` thiếu, `at` là chuỗi, `lesson` là chuỗi.
  - `course.test.ts`: ghim bài chờ gửi với `at` 1 và không ghim đè bài đã đồng bộ.
- [ ] **Step 2: Viết test trình duyệt** trong `worker-sync.browser.ts`, chạy với API và cơ sở dữ liệu thật trên máy: phiên trình duyệt A chọn một bài và đánh dấu một bài khác; phiên B cùng tài khoản mở trang chủ thấy đúng bài đó và bài kia "đã xong"; B mất mạng, đổi bài, có mạng lại, A quay lại tab thì thấy bài của B.
- [ ] **Step 3:** Run `pnpm --filter @htn/web test`. Expected: FAIL vì chưa có `course-sync`.
- [ ] **Step 4: Viết `course-sync.ts`, sửa `workspace.ts` và `pinLesson`.** Run lại. Expected: PASS.
- [ ] **Step 5: Viết `useCourseSync`,** gọi trong `WorkspaceShell`. `account-archive.ts` thêm `course: server.course` cạnh `reviewJournal`.
- [ ] **Step 6:** Run `python3 -B scripts/check_p09_restore_http.py --web` và `pnpm --filter @htn/web test:e2e`. Expected: PASS.
- [ ] **Step 7: Commit** `git commit -m "Dong bo bai dang hoc va dau da biet tren web"`

### Task 4: Quy tắc bài học bằng Swift

**Files:**
- Create: `packages/content/fixtures/course-cases.json`, `apps/web/src/course-cases.test.ts`, `apps/ios/Packages/HTNCore/Sources/HTNCore/Course.swift`, `apps/ios/Packages/HTNCore/Sources/HTNCore/CourseDays.swift`, `apps/ios/Packages/HTNCore/Tests/HTNCoreTests/CourseTests.swift`

**Interfaces — Produces:**

```swift
public struct CourseLesson: Codable, Equatable, Identifiable, Sendable { public let n: Int, level: String, title: String, ja: String; public var items: [String]; public var id: Int { n } }
public struct CoursePlace: Codable, Equatable, Sendable { public var lesson: Int?, held: Int? }
public struct CourseProgress: Sendable { public var learned: Set<String>; public var firstAt: [String: Int64] }
public enum Course {
    static func progress(_ entries: [KnowledgeEntry], _ units: [MemoryProjection.Unit], known: Set<String>) -> CourseProgress
    static func percent(_ items: [String], _ learned: Set<String>) -> Int
    static func current(_ lessons: [CourseLesson], _ progress: CourseProgress, chosen: Int?) -> CourseLesson?
    static func held(_ lessons: [CourseLesson], _ progress: CourseProgress, held: Int?, current: Int?) -> CourseLesson?
    static func jump(_ place: CoursePlace, _ lessons: [CourseLesson], _ progress: CourseProgress, to n: Int) -> CoursePlace
}
public struct CourseCount: Equatable, Sendable { public var done: Int, total: Int }
public struct CourseDays: Equatable, Sendable {
    public struct Yesterday { lesson: CourseLesson?, fresh: [String], reviewed: Int, forgotten: Int, lastStudied: Date? }
    public struct Today { review: CourseCount, again: Int, words: CourseCount, grammar: CourseCount }
    public struct Tomorrow { due: Int, fresh: Int, lesson: CourseLesson? }
    static func make(lessons:entries:units:progress:lesson:newCap:now:calendar:) -> CourseDays
}
public enum CoursePick: Equatable, Sendable { case due(limit: Int, fill: String?), lesson(CourseLesson, words: Int, grammar: Int), check(CourseLesson) }
public enum NewItems { case all, words, grammar }
public extension CourseDays.Today { func batch(newCap: Int, only: NewItems) -> (words: Int, grammar: Int) }
public extension KnowledgePack { func cards(_ pick: CoursePick, units: [MemoryProjection.Unit], known: Set<String>, now: Date) -> [Exercise] }
```

`cards` trả thẻ do `flashcards()` tạo. Mọi quy tắc theo `course.ts`, `days.ts`, `pick-cards.ts`.

- [ ] **Step 1: Viết tệp tình huống** `course-cases.json`: danh sách bài dùng chung (hai bài N5, một N4, một N3, mỗi bài 20 từ và 2 ngữ pháp), và mỗi tình huống gồm `reviews` (`[mã, "2026-12-24T23:59", mức, hoàn tác]`), `known`, `chosen`, `held`, `now`, `expect` (`learned`, `current`, `held`, `percent` từng cấp, `days`). Giờ không có múi giờ và hiểu là giờ của máy. Phủ: tài khoản mới; đoán bài từ mục mới học; ôn thẻ cũ không đổi bài; bài đã chọn; bài xong qua tuyến khác; hết 110 bài; bài giữ chỗ trùng bài đang học; lượt bị hoàn tác; 23:59 và 00:01; nghỉ hôm qua; đủ 8 mục; bài chỉ còn ngữ pháp; ngày mai sang bài mới. Thêm mảng `jumps` (`from`, `to`, `expect`): nhảy lần đầu, nhảy tiếp giữ chỗ cũ, quay lại, bài đã xong, bài không tồn tại.
- [ ] **Step 2: Chạy trên web trước.** `course-cases.test.ts` chạy từng tình huống qua hàm TypeScript có sẵn. Run `pnpm --filter @htn/web test course-cases`. Expected: PASS. Sửa sai một con số trong tệp để thấy test hỏng, rồi trả lại.
- [ ] **Step 3: Viết `CourseTests.swift`** đọc cùng tệp (dùng cách tìm tệp của `ContentPackTests`), dựng lượt ôn thành `SyncReviewEvent` và `MemoryEngine.replay`. Thêm test cho `cards`: thẻ đến hạn mọi cấp, cũ nhất trước; `fill` chỉ thêm thẻ chưa học của cấp đó; phiên bài giữ thứ tự và bỏ mục đã biết; kiểm tra nhanh lấy 10 mục khác nhau của bài; bài 6 mục lấy 6.
- [ ] **Step 4:** Run `swift test --package-path apps/ios/Packages/HTNCore --scratch-path build/swift`. Expected: FAIL, không có `Course`.
- [ ] **Step 5: Viết `Course.swift` và `CourseDays.swift`.** Ngày tính bằng `Calendar` truyền vào, không cộng 86400 giây.
- [ ] **Step 6:** Run lại. Expected: PASS.
- [ ] **Step 7: Commit** `git commit -m "Them quy tac bai hoc cho iPhone"`

### Task 5: Bảng chia bài trong gói học liệu iPhone

**Files:**
- Modify: `apps/ios/Packages/HTNCore/Sources/HTNCore/ContentPack.swift`, `apps/ios/Packages/HTNCore/Tests/HTNCoreTests/ContentPackTests.swift`, `ContentOwnerTests.swift`

**Interfaces:**
- Consumes: `CourseLesson` (Task 4).
- Produces: `KnowledgePack.lessons: [CourseLesson]?`, đã xếp theo `n`, đã bỏ mã lạ; `nil` khi gói không có hoặc bảng hỏng.

- [ ] **Step 1: Viết test:**
  - Tải gói v2 có `course` qua `fixtureProtocol` rồi `install`, mở lại `ContentPackStore` từ tệp: `lessons` có đủ bài và đúng thứ tự.
  - Gói không có `course` thì `lessons == nil`. Bảng hỏng (bài trùng số, cấp `N1`, `items` có số, `n` bằng 0) thì `lessons == nil` và mục học vẫn đọc được.
  - Mã không có trong gói bị bỏ khỏi `items`.
  - Gói v2 đã lưu bởi bản cũ (không có bảng bài) rồi tải lại cùng `generation` và `version`, `sha256` khác: `lessons` xuất hiện, `rollback()` vẫn về đúng bản trước đó.
  - Khôi phục về bản cũ chưa chia bài thì `lessons == nil`.
- [ ] **Step 2:** Run `swift test …` như Task 4. Expected: FAIL, không có `lessons`.
- [ ] **Step 3: Viết mã.** `CatalogManifest` giải mã `course.lessons` theo kiểu không ném lỗi. `PackEnvelope` thêm trường tùy chọn `course`, `verified()` lọc rồi gán vào gói. Trong `install`, cùng `generation` được coi là cùng bản khi trùng `sha256`, hoặc khi là gói v2 trùng `version` với gói đang dùng.
- [ ] **Step 4:** Run lại. Expected: PASS, kể cả test khôi phục và xuất gói đang có.
- [ ] **Step 5: Commit** `git commit -m "Giu bang chia bai trong goi hoc lieu iPhone"`

### Task 6: Kho, đồng bộ và loại phiên trên iPhone

**Files:**
- Create: `apps/ios/Packages/HTNCore/Sources/HTNCore/CourseSync.swift`, `apps/ios/Packages/HTNCore/Tests/HTNCoreTests/CourseSyncTests.swift`
- Modify: `SQLiteSyncStore.swift`, `QuickReview.swift`, `OwnerClient.swift` trong `HTNCore`; `Tests/HTNCoreTests/OfflineCompanionTests.swift`

**Interfaces — Produces:**

```swift
public enum CourseValue: Codable, Equatable, Sendable { case known(Bool), place(CoursePlace) }   // held nil phải mã hóa thành null
public struct CourseChange: Codable, Equatable, Sendable { public let key: String, value: CourseValue, at: Int64 }
public struct CoursePage: Decodable, Sendable { public let cursor: Int, more: Bool, changes: [CourseChange] }
public struct CourseBatch: Encodable, Sendable { public let cursor: Int, changes: [CourseChange] }
public struct CourseChoices: Codable, Equatable, Sendable {
    public private(set) var place: CoursePlace, known: Set<String>
    public mutating func choose(_ place: CoursePlace, now: Int64)
    public mutating func pin(_ lesson: Int)
    public mutating func mark(_ ids: [String], known: Bool, now: Int64)
    var batch: CourseBatch { get }
    mutating func apply(_ page: CoursePage, sent: [CourseChange])
}
// SQLiteSyncStore
public func course(_ session: SyncSession) throws -> CourseChoices
public func changeCourse(in session: SyncSession, _ change: @Sendable (inout CourseChoices) -> Void) throws -> CourseChoices
// OwnerClient
public func synchronizeCourse(store: SQLiteSyncStore, in local: SyncSession, using owner: OwnerSession) async throws
// QuickReview thêm: lesson: Int?, check: Bool?; minutes == 0 nghĩa là không tính giờ
public func startQuickReview(minutes: Int, version: Int, cards: [String], lesson: Int? = nil, check: Bool = false, in session: SyncSession) throws -> QuickReview
```

**Quy tắc:**
- Hợp nhất giống Task 3, kể cả `max(now, at + 1)` và ghim với `at` 1.
- Lưu ở dòng riêng `course/<ownerId>` trong `sync_state`, tách khỏi khối lượt ôn, vì khối đó bị ghi lại mỗi giây trong phiên thẻ.
- `logout`: còn thay đổi chờ thì giữ riêng phần chờ và đưa cursor về 0, hết thì xóa dòng.
- Phiên mới trùng `minutes`, `lesson`, `check` với phiên dở thì trả phiên dở, khác thì thay. `minutes` nhận 0, 1, 3, 5; 0 bắt buộc có `lesson`. `tick` không kết thúc phiên `minutes == 0`. Tối đa 30 thẻ.

- [ ] **Step 1: Viết `CourseSyncTests.swift`:** các tình huống hợp nhất như Task 3; `held` rỗng ra JSON `null`; lưu, đóng, mở lại kho vẫn còn; tài khoản B không thấy của A; đăng xuất khi còn chờ rồi đăng nhập lại gửi đúng một lần; `synchronizeCourse` gửi 201 mục thành hai lô và đọc tiếp khi `more`; API trả 404 thì ném lỗi, `pending` giữ nguyên, và `synchronize` của lượt ôn trong cùng kho vẫn chạy xong.
- [ ] **Step 2: Thêm test phiên** vào `OfflineCompanionTests.swift`: JSON `QuickReview` không có `lesson`, `check` vẫn giải mã; phiên bài qua 1000 giây `tick` chưa kết thúc và kết thúc khi hết thẻ; mở phiên khác thay phiên dở nhưng `pending` không mất lượt nào; mở lại cùng phiên giữ `position`; `minutes` 0 không có `lesson` bị từ chối.
- [ ] **Step 3:** Run `swift test …`. Expected: FAIL.
- [ ] **Step 4: Viết mã.** Run lại. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "Luu va dong bo bai hoc tren iPhone"`

### Task 7: Màu, tranh và khung bốn tab

**Files:**
- Create: `scripts/ios_art.mjs`, các `*.imageset` SVG trong `apps/ios/HTN/Assets.xcassets`, `apps/ios/HTN/Style.swift`, `apps/ios/HTN/Art.swift`
- Modify: `Theme.swift`, `ThemeTests.swift`, `HTNApp.swift`, `KnowledgeScreen.swift`, `MemoryScreen.swift`, `AccountScreen.swift`, `HTN.xcodeproj/project.pbxproj`, `HTNUITests/OfflineUITests.swift`

**Interfaces — Produces:**
- `Theme` có thêm `surface`, `line`, `thin`, `lip`, `here`, và `route(_ level: String) -> (fill: UInt32, text: UInt32, tint: UInt32)`, giá trị theo `apps/web/src/app.css`.
- `Style.swift`: `ActionStyle` (nút vàng có gờ, chữ `#2c211a`), `PlainStyle` (nút viền), `.paperCard()`, `.studySurface()`; toàn ứng dụng dùng `.fontDesign(.rounded)`.
- `Art.swift`: `StationView(level:)`, `TrainView(level:)`, `CatView()`, `ArtIcon(_ name:)`. Tranh ẩn với VoiceOver.
- `LearningTabs.Tab`: `station, line, review, me`, nhãn "Sân ga", "Lộ trình", "Ôn tập", "Tôi".
- `MaterialsSection` (tải, khôi phục, xuất học liệu), `PracticeScreen` (Luyện thêm), `LookupScreen` (Tra cứu), tách từ `KnowledgeScreen.swift`.

- [ ] **Step 1: Sửa `ThemeTests.swift`:** giá trị nền `#f3ead8`/`#1d1a20`, nút `#f0c24b`; tương phản ít nhất 4,5 cho chữ thường và chữ phụ trên nền và trên thẻ, chữ `#2c211a` trên nút vàng và ba màu tuyến, chữ tuyến trên nền nhạt của tuyến, ở cả hai chế độ. Run `swift test …`. Expected: FAIL.
- [ ] **Step 2: Đổi `Theme.swift`.** Run lại. Expected: PASS.
- [ ] **Step 3: Sửa test giao diện** theo khung mới, giữ nguyên điều chúng kiểm: "Cá nhân" → "Tôi", "Hôm nay" → "Sân ga"; học liệu và dự báo ở "Tôi"; nghe, playlist, bài tập, tra cứu ở "Ôn tập". Run `bash scripts/verify_ios_ui.sh`. Expected: FAIL, không có tab "Tôi".
- [ ] **Step 4: Sinh tranh.** `ios_art.mjs` đọc hình từ `art.tsx`, thay biến màu bằng giá trị sáng và tối trong `app.css`, ghi ảnh sáng/tối vào Assets: cảnh ga không có tàu, ba tàu, mèo, biểu tượng một màu. Tàu tách riêng để chuyển động được. Ghi SVG vào repo, script chỉ chạy tay khi web đổi tranh.
- [ ] **Step 5: Dựng khung bốn tab** và chuyển chỗ các phần theo bảng ở mục 4 của spec. Thêm tệp mới vào `project.pbxproj`. Tạm thời Sân ga giữ bảng số liệu cũ và Lộ trình hiện một dòng chờ; Task 8 và Task 9 thay hai chỗ này.
- [ ] **Step 6:** Run lại Step 3. Expected: PASS.
- [ ] **Step 7: Commit** `git commit -m "Doi mau, tranh va bon tab tren iPhone"`

### Task 8: Sân ga

**Files:**
- Create: `apps/ios/Packages/HTNCore/Sources/HTNCore/CourseStudy.swift`, `apps/ios/HTN/HomeScreen.swift`, `apps/ios/HTN/OfflineFixture/course.json`
- Modify: `OfflineModel.swift`, `HTNApp.swift`, `project.pbxproj`, `CourseTests.swift`, `OfflineUITests.swift`

**Interfaces:**
- Consumes: Task 4, 5, 6, 7.
- Produces:

```swift
public struct CourseStudy: Sendable {
    public let lessons: [CourseLesson], progress: CourseProgress, lesson: CourseLesson?, held: CourseLesson?, days: CourseDays
    public init?(pack: KnowledgePack?, units: [MemoryProjection.Unit], choices: CourseChoices, now: Date, calendar: Calendar)
}
// OfflineModel
@Published private(set) var study: CourseStudy?
@Published private(set) var choices: CourseChoices
func refreshStudy(now: Date) async
func jump(to n: Int) async -> Bool
func mark(_ lesson: CourseLesson, known: Bool) async -> Bool
func start(_ pick: CoursePick, minutes: Int) async -> Bool
```

- `performSync` gọi `synchronizeCourse` sau khi lượt ôn đồng bộ xong, nuốt lỗi, không đổi `syncStatus`. `jump` và `mark` lưu trên máy rồi gọi đồng bộ nếu có mạng.
- `study` tính ngoài luồng chính, khi gói, lịch sử hoặc lựa chọn đổi và theo nhịp 30 giây đang có. Không tính trong `tick`.
- `course.json`: gói giả có bài 13, 14, 15 (N5), 26 (N4), 51 (N3), mỗi bài 9 từ, 2 kanji, 1 ngữ pháp. Tham số `--htn-course` cài gói này khi chạy thử trên Simulator.

- [ ] **Step 1: Viết test lõi** cho `CourseStudy`: gói không chia bài trả `nil`; cùng dữ liệu nhưng `now` qua nửa đêm thì vé Hôm nay về 0 và lượt vừa học sang Hôm qua.
- [ ] **Step 2: Viết test giao diện** `testStationShowsLessonAndToday`, chạy với `--htn-course`: thấy "Bạn đang ở N5, bài 13", nút "Học bài 13", các dòng "Ôn thẻ đến hạn", "Từ mới bài 13 0/7", "Ngữ pháp mới 0/1" mà không cuộn; vuốt sang thấy "Ngày mai"; bấm "Đổi bài khác" sang tab Lộ trình. Chạy lại ở cỡ chữ `accessibilityExtraExtraExtraLarge`: nút học và dòng việc cuộn tới được, bấm được, không bị cắt.
- [ ] **Step 3: Viết test giao diện** `testOldPackLeadsToDownload`: cài gói P08 (chưa chia bài), mở một phiên rồi "Để sau"; Sân ga ghi "Học liệu trên máy chưa chia bài", hiện dải "Đang làm dở", bấm "Làm tiếp" mở đúng thẻ.
- [ ] **Step 4:** Run `swift test …`, rồi `HTN_IOS_TEST_ONLY=HTNUITests/OfflineUITests/testStationShowsLessonAndToday bash scripts/verify_ios_ui.sh`. Expected: FAIL.
- [ ] **Step 5: Viết `CourseStudy`, phần `OfflineModel` và `HomeScreen`** theo mục 4 của spec, đủ sáu trạng thái trong bảng. Nút tải dùng chung `downloadPack` và `htn-cellular-download`. Nút chính: "Học tiếp bài N" khi đã học ít nhất một mục, "Học bài N" khi chưa.
- [ ] **Step 6:** Run lại hai test giao diện và test lõi. Expected: PASS. Chụp Sân ga ở khung 375×812 nền sáng và tối, tự xem: bảng ga, nút và vé Hôm nay nằm trọn màn đầu.
- [ ] **Step 7: Commit** `git commit -m "Them trang San ga tren iPhone"`

### Task 9: Lộ trình và chi tiết bài

**Files:**
- Create: `apps/ios/HTN/RoadmapScreen.swift`
- Modify: `HTNApp.swift`, `HomeScreen.swift`, `project.pbxproj`, `OfflineUITests.swift`

**Interfaces:**
- Consumes: `study`, `jump`, `mark`, `start` (Task 8), `KnowledgeDetail`.
- Produces: `RoadmapScreen(model:open:)`, `LessonScreen(lesson:model:open:)`, `KanaScreen()`. `open` mở phiên vừa tạo.

- [ ] **Step 1: Viết test giao diện** `testJumpAcrossLinesOfflineAndBack`: Lộ trình → tuyến N4 → "Bài 26" → "Học bài này" → chấm một thẻ → "Để sau". Sân ga ghi N4 bài 26 và "Đang giữ chỗ ở N5 bài 13" (mở sẵn bằng cách học một thẻ ở bài 13). Bấm "Quay lại bài 13" thì về N5. Tắt, mở lại vẫn đúng.
- [ ] **Step 2: Viết test giao diện** `testKnownLessonCanBeUndone`: bài 14 → "Tôi đã biết bài này" → "Đánh dấu đã biết" → "Đã học 12/12 mục, 100%" → "Bỏ đánh dấu đã biết" → 0%.
- [ ] **Step 3:** Run hai test. Expected: FAIL.
- [ ] **Step 4: Viết `RoadmapScreen.swift`.** Nhãn VoiceOver của ga: "Bài 26, Giải thích lý do, chưa học". Bảng chữ lấy đúng các hàng `kana` trong `curriculum-model.ts`. Mở tab thì cuộn tới bài đang học.
- [ ] **Step 5:** Run lại. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "Them lo trinh va chi tiet bai tren iPhone"`

### Task 10: Phiên thẻ

**Files:**
- Modify: `QuickReviewScreen.swift`, `OfflineModel.swift`, `OfflineUITests.swift`

**Interfaces:**
- Consumes: `start`, `mark`, `QuickReview.lesson/check`.
- Produces: `startQuick(_ minutes:)` chọn `.due(limit: minutes * 5, fill: lessons == nil ? cấp đã lưu : nil)`. Màn hoàn thành theo từng loại phiên.

- [ ] **Step 1: Viết test giao diện** `testLessonSessionFinishesAndCounts`: học hết 8 thẻ của bài 13, thấy "Hoàn thành!", về Sân ga thấy "Từ mới bài 13 7/7", "Ngữ pháp mới 1/1"; tab Tôi ghi "8 lượt chờ đồng bộ".
- [ ] **Step 2: Viết test giao diện** `testQuickCheckOffersToMark`: kiểm tra nhanh bài 14, chấm 10 thẻ "Được", thấy "Bạn nhớ 10/10. Đánh dấu cả bài 14 là đã biết?", đồng ý, bài 14 "đã xong", Sân ga vẫn ở bài 13. Chạy lại với 3 thẻ "Quên": không hỏi.
- [ ] **Step 3: Viết test giao diện** `testNothingDueOffersLesson`: tài khoản mới, bấm "3 phút" thấy "Hết thẻ đến hạn" và nút "Học bài 13".
- [ ] **Step 4:** Run ba test. Expected: FAIL.
- [ ] **Step 5: Viết mã.** Phiên không tính giờ thì ẩn dòng giây. Thay ⚡ 🔥 🎉 bằng `ArtIcon` và mèo. Bốn mức chấm dùng màu web. Giữ nguyên các nhãn "Lật thẻ", "Quên", "Khó", "Được", "Dễ", "Để sau", "Thẻ N / M". Kiểm tra nhanh gọi `pin` cho bài đang đoán trước khi bắt đầu.
- [ ] **Step 6:** Run lại. Expected: PASS.
- [ ] **Step 7: Commit** `git commit -m "Phien the theo bai va kiem tra nhanh tren iPhone"`

### Task 11: Ôn tập, Tôi và widget

**Files:**
- Modify: `MemoryScreen.swift`, `AccountScreen.swift`, `KnowledgeScreen.swift`, `ExerciseScreen.swift`, `OfflineAudioScreen.swift`, `HTNApp.swift`, `HTNWidget/KnowledgeWidget.swift`, `project.pbxproj`, `OfflineUITests.swift`

**Interfaces:**
- Consumes: Task 7, 8.
- Produces: dữ liệu widget `progress` thêm khóa tùy chọn `lesson: Int`, giữ `streak` và `due`.

- [ ] **Step 1: Sửa và thêm test giao diện:** sau khi chấm "Quên" một thẻ, Ôn tập có mục "Cần chú ý" ghi chữ Nhật và nghĩa, không có mã `-unit`; trang lịch dự kiến có nhãn "Quên", "Được", không có "Học lại", "Tốt". Mục không có trong gói vẫn hiện mã, nên `testOrderedUndoAfterRelaunch` giữ nguyên phần kiểm dòng lịch sử. `testRetentionPreviewMatchesWebAfterRelaunch` tìm mục tiêu ghi nhớ trong Tôi và dùng nhãn mới.
- [ ] **Step 2:** Run `bash scripts/verify_ios_ui.sh`. Expected: FAIL.
- [ ] **Step 3: Viết mã.** Tên lấy từ gói theo `unitId`, lập bảng tra một lần khi gói đổi. Tôi có chuỗi ngày và dự báo. Widget có số thẻ, chuỗi ngày, "Bài N", màu giấy, ngọn lửa vẽ. Màn chúc mừng bỏ emoji và nền kính.
- [ ] **Step 4:** Run lại. Expected: PASS. Rồi `grep -nE "🔥|⚡|🎉|☀️|🌙|thinMaterial|regularMaterial" -r apps/ios/HTN apps/ios/HTNWidget`. Expected: không có dòng nào.
- [ ] **Step 5: Commit** `git commit -m "Lam moi On tap, Toi va widget"`

### Task 12: Học liệu thật, tài liệu và kiểm thử toàn bộ

**Files:**
- Modify: `OfflineUITests.swift` (`testPublishedCatalogOffline`), `README.md`, `docs/operations.md`, `docs/images/ios-*.png`

- [ ] **Step 1: Sửa `testPublishedCatalogOffline`** (chạy với 110 bài thật và API trên máy): trước khi đăng nhập trên iPhone, test gửi `place` bài 26 qua `sync/course` như thể từ web. Tải học liệu, mở lại ngoại tuyến, Sân ga phải ghi "Bạn đang ở N4, bài 26". Tuyến N3 có bài 110. Học một thẻ của bài 26. Các phần kiểm âm thanh, đăng xuất giữ nguyên.
- [ ] **Step 2: Cập nhật tài liệu:** README phần iPhone và ảnh chụp; `operations.md` thêm bảng mới trong sao lưu và các bước cập nhật iPhone ở mục 10 của spec.
- [ ] **Step 3:** Run `pnpm verify`. Expected: thoát mã 0. Đọc nhật ký để chắc từng ca iPhone thật sự chạy, không chỉ dựa vào mã thoát.
- [ ] **Step 4: Xem bằng mắt** các màn Sân ga, Lộ trình, chi tiết bài, phiên thẻ, Ôn tập, Tôi ở khung 375×812: nền sáng, nền tối, cỡ chữ lớn nhất. Sửa chỗ tràn hoặc bị che.
- [ ] **Step 5: Commit** `git commit -m "Cap nhat tai lieu va kiem thu iPhone"`

## Sau khi xong, phải xin phép từng việc

Không thuộc task nào ở trên và không làm khi chưa có lời đồng ý riêng:

1. Gộp thành một commit, nhập vào `main`.
2. Sao lưu, rồi đưa cơ sở dữ liệu, API và web lên. `deploy-staging.sh` chạy đúng thứ tự đó, nhưng dựng web trước khi đổi cơ sở dữ liệu nên lỗi dựng sẽ dừng sớm.
3. Kiểm tra gói đang phát hành có 110 bài, rồi cài bản Release lên iPhone 11 Pro theo các bước ở spec.
