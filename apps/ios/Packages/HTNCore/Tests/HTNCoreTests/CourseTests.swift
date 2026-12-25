import Foundation
@testable import HTNCore
import Testing

/// The web runs the same file in course-cases.test.ts. Times have no zone and mean the local clock.
struct CourseCases: Decodable {
    struct Place: Decodable, Equatable { let lesson: Int?, held: Int? }
    struct Count: Decodable, Equatable { let done: Int, total: Int }
    struct Yesterday: Decodable, Equatable { let lesson: Int?, fresh: [String], reviewed: Int, forgotten: Int, lastStudied: String? }
    struct Today: Decodable, Equatable { let review: Count, again: Int, words: Count, kanji: Count, grammar: Count }
    struct Tomorrow: Decodable, Equatable { let due: Int, fresh: Int, lesson: Int? }
    struct Expected: Decodable, Equatable {
        let learned: [String], current: Int?, held: Int?, percent: [String: Int]
        let yesterday: Yesterday, today: Today, tomorrow: Tomorrow
    }
    struct Review: Decodable {
        let id: String, at: String, rating: Int, undone: Bool
        init(from decoder: Decoder) throws {
            var row = try decoder.unkeyedContainer()
            id = try row.decode(String.self)
            at = try row.decode(String.self)
            rating = try row.decode(Int.self)
            undone = try row.isAtEnd ? false : row.decode(Bool.self)
        }
    }
    struct Case: Decodable { let name: String, reviews: [Review], known: [String], chosen: Int?, held: Int?, now: String, expect: Expected }
    struct Jump: Decodable { let name: String, reviews: [Review], known: [String], from: Place, to: Int, expect: Place }
    struct Split: Decodable { let cap: Int, done: CourseSplit, left: CourseSplit, expect: CourseSplit }
    struct Day: Decodable, Equatable { let day: String, cards: Int, missed: Int }
    struct Weak: Decodable, Equatable { let id: String, missed: Int }
    struct Board: Decodable, Equatable { let due: [String: Int], weak: [Weak], week: [Int], history: [Day] }
    struct BoardCase: Decodable { let name: String, reviews: [Review], now: String, expect: Board }
    /// A row of text, ending with a text or a yes or no.
    struct Row: Decodable {
        var texts: [String] = [], yes: Bool?
        init(from decoder: Decoder) throws {
            var row = try decoder.unkeyedContainer()
            while !row.isAtEnd {
                if let text = try? row.decode(String.self) { texts.append(text) } else { yes = try row.decode(Bool.self) }
            }
        }
    }
    let lessons: [CourseLesson], cases: [Case], jumps: [Jump]
    let splits: [Split], kanjiLevels: [String: String], align: [Row], readings: [Row], kanaFirst: [Row], typed: [Row], boards: [BoardCase]

    static func load() throws -> CourseCases {
        var directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while directory.path != "/" {
            let file = directory.appendingPathComponent("packages/content/fixtures/course-cases.json")
            if FileManager.default.fileExists(atPath: file.path) { return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file)) }
            directory.deleteLastPathComponent()
        }
        throw CocoaError(.fileNoSuchFile)
    }
}

func localTime(_ text: String) throws -> Date {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.dateFormat = "yyyy-MM-dd'T'HH:mm"
    return try #require(format.date(from: text))
}

func courseEntry(_ id: String, _ level: String = "N5", _ kind: String = "vocabulary", senses: Int = 1, reading: String = "れい", text: String? = nil) -> KnowledgeEntry {
    KnowledgeEntry(id: id, kind: kind, visibility: "public", text: text ?? "例" + id, level: level, readings: [reading], romaji: [],
        formation: "", relatedIds: [], source: .init(url: "https://fixtures.example.invalid/", license: "FIXTURE", attribution: "Mẫu"),
        senses: (0..<senses).map { .init(id: "\(id)-sense-\($0)", unitId: "\(id)-unit" + ($0 > 0 ? "-\($0)" : ""), meaningKey: id, meaning: "nghĩa " + id) },
        questions: nil)
}

func coursePack(_ lessons: [CourseLesson], split: Bool = false) -> KnowledgePack {
    KnowledgePack(schemaVersion: 2, version: 1, entries: lessons.flatMap { lesson in
        lesson.items.map { courseEntry($0, lesson.level, $0.dropFirst().first == "g" ? "grammar" : "vocabulary") }
    }, invalidQuestionRevisions: nil, lessons: split ? lessons : nil)
}

func courseUnits(_ reviews: [CourseCases.Review]) throws -> [MemoryProjection.Unit] {
    var journal: [SyncJournalEntry] = []
    let events = try reviews.enumerated().map { index, row in
        let id = String(format: "00000000-0000-4000-8000-%012d", index + 1)
        if row.undone {
            journal.append(try JSONDecoder().decode(SyncJournalEntry.self, from: Data("""
                {"changeId":"\(id)","cursor":"\(id)","change":{"type":"review.invalidated","targetEventId":"\(id)","reason":"undo"}}
                """.utf8)))
        }
        return SyncReviewEvent(eventId: id, memoryUnitId: row.id + "-unit",
            occurredAt: try localTime(row.at).formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
            schedulerConfigId: MemoryEngine.defaultConfigId, contentVersion: 1,
            outcome: row.rating == 1 ? .incorrect : .correctIndependent, rating: row.rating, mode: .recall)
    }
    return try MemoryEngine.replay(journal, pending: events).units
}

@Test func lessonRulesMatchTheWeb() throws {
    let file = try CourseCases.load()
    #expect(file.cases.count == 20 && file.jumps.count == 9)
    let pack = coursePack(file.lessons)
    let day = DateFormatter()
    day.locale = Locale(identifier: "en_US_POSIX")
    day.dateFormat = "yyyy-MM-dd"
    for item in file.cases {
        let units = try courseUnits(item.reviews)
        let progress = Course.progress(pack.entries, units, known: Set(item.known))
        let lesson = Course.current(file.lessons, progress, chosen: item.chosen)
        let days = CourseDays.make(lessons: file.lessons, entries: pack.entries, units: units, progress: progress,
                                   lesson: lesson, newCap: 8, now: try localTime(item.now), calendar: .current)
        func count(_ value: CourseCount) -> CourseCases.Count { .init(done: value.done, total: value.total) }
        let result = CourseCases.Expected(
            learned: progress.learned.sorted(), current: lesson?.n,
            held: Course.held(file.lessons, progress, held: item.held, current: lesson?.n)?.n,
            percent: Dictionary(uniqueKeysWithValues: ["N5", "N4", "N3"].map { level in
                (level, Course.percent(file.lessons.filter { $0.level == level }.flatMap(\.items), progress.learned))
            }),
            yesterday: .init(lesson: days.yesterday.lesson?.n, fresh: days.yesterday.fresh, reviewed: days.yesterday.reviewed,
                             forgotten: days.yesterday.forgotten, lastStudied: days.yesterday.lastStudied.map(day.string)),
            today: .init(review: count(days.today.review), again: days.today.again, words: count(days.today.words), kanji: count(days.today.kanji), grammar: count(days.today.grammar)),
            tomorrow: .init(due: days.tomorrow.due, fresh: days.tomorrow.fresh, lesson: days.tomorrow.lesson?.n))
        #expect(result == item.expect, Comment(rawValue: item.name))
    }
    for item in file.jumps {
        let progress = Course.progress(pack.entries, try courseUnits(item.reviews), known: Set(item.known))
        let place = Course.jump(.init(lesson: item.from.lesson, held: item.from.held), file.lessons, progress, to: item.to)
        #expect(CourseCases.Place(lesson: place.lesson, held: place.held) == item.expect, Comment(rawValue: "jump: " + item.name))
    }
}

@Test func percentagesRoundDown() {
    #expect(Course.percent(["a", "b", "c"], ["a", "b"]) == 66)
    let many = (0..<1000).map(String.init)
    #expect(Course.percent(many, Set(many.dropFirst())) == 99)
    #expect(Course.percent(many, Set(many)) == 100)
    #expect(Course.percent([], []) == 0)
}

@Test func aBatchFinishesTodayAndThenOffersMore() {
    func batch(_ words: Int, _ kanji: Int, _ grammar: Int, _ only: NewItems) -> CourseSplit {
        CourseDays.Today(review: .init(done: 0, total: 0), again: 0, words: .init(done: words, total: 5), kanji: .init(done: kanji, total: 2),
                         grammar: .init(done: grammar, total: 1)).batch(newCap: 8, left: .init(words: 20, kanji: 6, grammar: 2), only: only)
    }
    #expect(batch(3, 2, 0, .all) == .init(words: 2, grammar: 1))
    #expect(batch(3, 2, 0, .words) == .init(words: 2))
    #expect(batch(5, 0, 0, .words) == .init(words: 8))
    #expect(batch(5, 2, 0, .kanji) == .init(kanji: 4))
    #expect(batch(5, 2, 1, .grammar) == .init(grammar: 2))
    #expect(batch(5, 2, 1, .all) == .init(words: 5, kanji: 2, grammar: 1))
}

@Test func picksCardsLikeTheWeb() throws {
    let file = try CourseCases.load()
    let pack = coursePack(file.lessons)
    let now = try localTime("2026-12-25T10:00")
    let json = """
        [["b0","2026-12-20T09:00",3],["a0","2026-12-01T09:00",3],["c0","2026-12-22T09:00",3],["a1","2026-12-25T09:59",3]]
        """
    let units = try courseUnits(JSONDecoder().decode([CourseCases.Review].self, from: Data(json.utf8)))
    func picked(_ pick: CoursePick, known: Set<String> = []) -> [String] {
        pack.cards(pick, units: units, known: known, now: now).map { $0.question.unitId.replacingOccurrences(of: "-unit", with: "") }
    }
    #expect(picked(.due(limit: 5, only: nil, fill: nil), known: ["a0"]) == ["a0", "b0", "c0"])
    #expect(picked(.due(limit: 2, only: nil, fill: nil)) == ["a0", "b0"])
    #expect(picked(.due(limit: 5, only: nil, fill: "N4"), known: ["c1"]) == ["a0", "b0", "c0", "c2", "c3"])
    let first = file.lessons[0]
    #expect(picked(.lesson(first, .init(words: 2, grammar: 1)), known: ["a2"]) == ["a3", "a4", "ag0"])
    #expect(picked(.lesson(first, .init(grammar: 2))) == ["ag0", "ag1"])
    #expect(picked(.due(limit: 5, only: "grammar", fill: nil)) == [] && picked(.due(limit: 1, only: "vocabulary", fill: nil)) == ["a0"])
    #expect(picked(.items(["ag1", "gone", "b0", "ag1"])) == ["ag1", "b0"])
    let check = picked(.check(first))
    #expect(check.count == 10 && Set(check).count == 10 && Set(check).isSubset(of: Set(first.items)))
    let short = CourseLesson(n: 9, level: "N5", title: "Ngắn", ja: "短", items: Array(first.items.prefix(6)))
    #expect(Set(picked(.check(short))) == Set(short.items))
    // Every meaning of a new item becomes a card; a check asks each item once.
    let two = KnowledgePack(schemaVersion: 2, version: 1, entries: [courseEntry("x", senses: 2)], invalidQuestionRevisions: nil)
    let only = CourseLesson(n: 1, level: "N5", title: "", ja: "", items: ["x"])
    #expect(two.cards(.lesson(only, .init(words: 8, grammar: 1)), units: [], known: [], now: now).count == 2)
    #expect(two.cards(.check(only), units: [], known: [], now: now).count == 1)
}

@Test func todayStartsOverAfterMidnight() throws {
    let file = try CourseCases.load()
    let json = #"[["a0","2026-12-25T23:50",3],["a1","2026-12-25T23:51",3],["a2","2026-12-25T23:52",3]]"#
    let units = try courseUnits(JSONDecoder().decode([CourseCases.Review].self, from: Data(json.utf8)))
    func study(_ time: String, split: Bool = true) throws -> CourseStudy? {
        CourseStudy(pack: coursePack(file.lessons, split: split), units: units, choices: CourseChoices(), now: try localTime(time), calendar: .current)
    }
    let before = try #require(try study("2026-12-25T23:59"))
    #expect(before.lesson?.n == 1 && before.held == nil)
    #expect(before.days.today.words == .init(done: 3, total: 7) && before.days.yesterday.reviewed == 0)
    let after = try #require(try study("2026-12-26T00:01"))
    #expect(after.days.today.words == .init(done: 0, total: 7) && after.days.yesterday.reviewed == 3)
    #expect(try study("2026-12-26T00:01", split: false) == nil)
    #expect(CourseStudy(pack: nil, units: [], choices: CourseChoices(), now: .now, calendar: .current) == nil)
}

@Test func theBundledLessonsInstall() async throws {
    var folder = URL(fileURLWithPath: #filePath)
    while !FileManager.default.fileExists(atPath: folder.appendingPathComponent("apps/ios/HTN").path) { folder.deleteLastPathComponent() }
    let store = ContentPackStore(file: FileManager.default.temporaryDirectory.appendingPathComponent("htn-course-\(UUID()).json"))
    let pack = try await store.install(Data(contentsOf: folder.appendingPathComponent("apps/ios/HTN/OfflineFixture/course.json")))
    #expect(pack.lessons?.map(\.n) == [13, 14, 15, 26, 51] && pack.lessons?.allSatisfy { $0.items.count == 12 } == true)
    #expect(pack.lessons?[0].test?.count == 10 && pack.lessons?[1].test == nil && pack.extras?.pictures.isEmpty == false)
}

@Test func splitsReadingsAndBoardsMatchTheWeb() throws {
    let file = try CourseCases.load()
    for item in file.splits {
        #expect(CourseSplit.plan(cap: item.cap, done: item.done, left: item.left) == item.expect, "\(item.left), cap \(item.cap)")
    }
    let levels = Dictionary(uniqueKeysWithValues: file.kanjiLevels.map { (Character($0.key), $0.value) })
    #expect(Ruby.levels([courseEntry("k", "N4", "kanji", text: "走"), courseEntry("w", text: "人")]) == ["走": "N4"])
    for row in file.align { #expect(Ruby.align(row.texts[0], row.texts[1]) == row.texts[2]) }
    for row in file.readings {
        let mode = try #require(RubyMode(rawValue: row.texts[2]))
        let shown = Ruby.visible(Ruby.segments(row.texts[0]), level: row.texts[1], mode: mode, levels: levels)
        #expect(shown.map { part in part.text + (part.reading.map { "[\($0)]" } ?? "") }.joined() == row.texts[3])
    }
    for row in file.kanaFirst {
        #expect(Ruby.kanaFirst(row.texts[0], level: row.texts[1], mode: try #require(RubyMode(rawValue: row.texts[2])), levels: levels) == row.yes, "\(row.texts)")
    }
    #expect(Ruby.word("今日は", "きょうわ") == [JapaneseSegment("今日は", reading: "きょうわ")])
    for row in file.typed {
        let question = MiniQuestion(kind: .type, ask: "", why: "", review: [], entry: courseEntry("t", reading: row.texts[0]), answer: row.texts[0])
        #expect(question.isRight(row.texts[1]) == row.yes, "\(row.texts)")
    }
    let pool = coursePack(file.lessons).entries + [courseEntry("ak0", "N5", "kanji")]
    let day = DateFormatter()
    day.locale = Locale(identifier: "en_US_POSIX")
    day.dateFormat = "yyyy-MM-dd"
    for item in file.boards {
        let board = ReviewBoard(entries: pool, units: try courseUnits(item.reviews), now: try localTime(item.now), calendar: .current)
        var due = ["vocabulary": 0, "kanji": 0, "grammar": 0].merging(board.due) { $1 }
        due["all"] = board.total
        let result = CourseCases.Board(due: due, weak: board.weak.map { .init(id: $0.id, missed: $0.missed) }, week: board.week,
                                       history: board.history.map { .init(day: day.string(from: $0.start), cards: $0.cards, missed: $0.missed) })
        #expect(result == item.expect, Comment(rawValue: item.name))
    }
}

private func fakeSources() -> (CourseLesson, MiniSources) {
    let words = (1...6).map { courseEntry("w\($0)", text: "語\($0)") }
    let grammar = KnowledgeEntry(id: "g", kind: "grammar", visibility: "public", text: "へ", level: "N5", readings: [], romaji: [],
        formation: "駅へ行きます。", relatedIds: [], source: .init(url: "", license: "", attribution: ""),
        senses: [.init(id: "s", unitId: "g-unit", meaningKey: "g", meaning: "「へ」 — Hướng di chuyển. Nghĩa của câu là “Tôi đi về phía ga”.")], questions: nil)
    let listening = ListeningLesson(id: "l", level: "N5", content: "駅です。", question: "どこですか。", answer: "駅", explanation: "Ở ga.",
                                    choices: ["駅", "山", "川", "店"], segments: nil)
    let ids = words.map(\.id)
    let slots: [CourseSlot] = [.init(k: .words, ids: Array(ids.prefix(5))), .init(k: .pictures, ids: Array(ids.prefix(4))),
        .init(k: .reading, id: "w1", o: ["れい", "らい", "れん", "でい"]), .init(k: .blank, id: "g", o: ["を", "が", "は"]),
        .init(k: .type, id: "w2"), .init(k: .order, id: "g"), .init(k: .listen, id: "l")]
    let lesson = CourseLesson(n: 1, level: "N5", title: "Ga", ja: "へ", items: ids + ["g"], listening: ["l"], test: slots.map { [$0] })
    let entries = Dictionary(uniqueKeysWithValues: (words + [grammar]).map { ($0.id, $0) })
    return (lesson, MiniSources(entries: entries, listening: ["l": listening], extras: .init(
        ruby: ["g": "駅[えき]|{へ}|行[い]きます。", "l": "どこですか。|駅[えき]|山[やま]|川[かわ]|店[みせ]"],
        pictures: Dictionary(uniqueKeysWithValues: ids.map { ($0, "1F689") }))))
}

@Test func everyKindOfQuestionHasOneRightAnswer() throws {
    let (lesson, sources) = fakeSources()
    for _ in 0..<20 {
        let test = try #require(MiniQuestion.test(lesson, sources))
        #expect(test.map(\.kind) == [.words, .pictures, .reading, .blank, .type, .order, .listen])
        #expect(test[0].pairs.count == 5 && test[0].right.sorted() == Array(0..<5) && test[1].pairs.allSatisfy { $0.picture != nil })
        for index in [2, 3, 6] { #expect(test[index].options.count == 4 && test[index].options.filter(test[index].isRight).count == 1) }
        #expect(test[3].before == "駅[えき]" && test[3].answer == "へ" && test[3].after == "行[い]きます。" && test[3].meaning == "Tôi đi về phía ga")
        #expect(test[3].why == "へ: Hướng di chuyển.")
        #expect(test[4].isRight("rei") && !test[4].isRight("rai"))
        let pieces = ["駅[えき]", "へ", "行[い]きます。"]
        #expect(test[5].options != pieces && test[5].options.sorted() == pieces.sorted() && test[5].isRight(pieces.joined()))
        #expect(!test[5].isRight(test[5].options.joined()))
    }
}

@Test func aTestThatCannotBeWholeIsNotOffered() {
    let (lesson, sources) = fakeSources()
    var quiet = sources
    quiet.listening = [:]
    #expect(MiniQuestion.test(lesson, quiet) == nil)
    var old = lesson
    old.test = nil
    #expect(MiniQuestion.test(old, sources) == nil)
}

@Test func aBrokenTestDoesNotCostTheLesson() throws {
    let start = #"{"n":1,"level":"N5","title":"Ga","ja":"へ","items":["a"],"listening":["l"],"test":"#
    func test(_ slots: String) throws -> CourseLesson { try JSONDecoder().decode(CourseLesson.self, from: Data((start + slots + "}").utf8)) }
    #expect(try test(#"[[{"k":"type","id":"a"}]]"#).test?.count == 1)
    for slots in [#"[[{"k":"new-kind","id":"a"}]]"#, #"[[{"k":"words","id":"a"}]]"#, "5"] {
        let lesson = try test(slots)
        #expect(lesson.test == nil && lesson.items == ["a"] && lesson.listening == ["l"])
    }
}

@Test func aStampKeepsItsFirstDay() {
    var choices = CourseChoices()
    #expect(choices.stamp(3) == nil)
    choices.mark([CourseChoices.stampKey(3)], known: true, now: 1_780_000_000_000)
    choices.mark([CourseChoices.stampKey(3)], known: true, now: 1_790_000_000_000)
    #expect(choices.stamp(3) == Date(timeIntervalSince1970: 1_780_000_000))
    #expect(choices.batch.changes.map(\.key) == ["known:ga-3"])
}
