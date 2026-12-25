import Foundation
@testable import HTNCore
import Testing

/// The web runs the same file in course-cases.test.ts. Times have no zone and mean the local clock.
struct CourseCases: Decodable {
    struct Place: Decodable, Equatable { let lesson: Int?, held: Int? }
    struct Count: Decodable, Equatable { let done: Int, total: Int }
    struct Yesterday: Decodable, Equatable { let lesson: Int?, fresh: [String], reviewed: Int, forgotten: Int, lastStudied: String? }
    struct Today: Decodable, Equatable { let review: Count, again: Int, words: Count, grammar: Count }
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
    let lessons: [CourseLesson], cases: [Case], jumps: [Jump]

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

func courseEntry(_ id: String, _ level: String = "N5", _ kind: String = "vocabulary", senses: Int = 1) -> KnowledgeEntry {
    KnowledgeEntry(id: id, kind: kind, visibility: "public", text: "例" + id, level: level, readings: ["れい"], romaji: [],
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
            today: .init(review: count(days.today.review), again: days.today.again, words: count(days.today.words), grammar: count(days.today.grammar)),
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
    func today(_ words: (Int, Int), _ grammar: (Int, Int)) -> CourseDays.Today {
        .init(review: .init(done: 0, total: 0), again: 0, words: .init(done: words.0, total: words.1), grammar: .init(done: grammar.0, total: grammar.1))
    }
    #expect(today((3, 7), (0, 1)).batch(newCap: 8, only: .all) == (4, 1))
    #expect(today((3, 7), (0, 1)).batch(newCap: 8, only: .words) == (4, 0))
    #expect(today((7, 7), (0, 1)).batch(newCap: 8, only: .words) == (8, 0))
    #expect(today((7, 7), (1, 1)).batch(newCap: 8, only: .all) == (8, 1))
    #expect(today((7, 7), (1, 1)).batch(newCap: 8, only: .grammar) == (0, 1))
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
    #expect(picked(.due(limit: 5, fill: nil), known: ["a0"]) == ["a0", "b0", "c0"])
    #expect(picked(.due(limit: 2, fill: nil)) == ["a0", "b0"])
    #expect(picked(.due(limit: 5, fill: "N4"), known: ["c1"]) == ["a0", "b0", "c0", "c2", "c3"])
    let first = file.lessons[0]
    #expect(picked(.lesson(first, words: 2, grammar: 1), known: ["a2"]) == ["a3", "a4", "ag0"])
    #expect(picked(.lesson(first, words: 0, grammar: 2)) == ["ag0", "ag1"])
    let check = picked(.check(first))
    #expect(check.count == 10 && Set(check).count == 10 && Set(check).isSubset(of: Set(first.items)))
    let short = CourseLesson(n: 9, level: "N5", title: "Ngắn", ja: "短", items: Array(first.items.prefix(6)))
    #expect(Set(picked(.check(short))) == Set(short.items))
    // Every meaning of a new item becomes a card; a check asks each item once.
    let two = KnowledgePack(schemaVersion: 2, version: 1, entries: [courseEntry("x", senses: 2)], invalidQuestionRevisions: nil)
    let only = CourseLesson(n: 1, level: "N5", title: "", ja: "", items: ["x"])
    #expect(two.cards(.lesson(only, words: 8, grammar: 1), units: [], known: [], now: now).count == 2)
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
}
