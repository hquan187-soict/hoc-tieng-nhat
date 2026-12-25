import Foundation

public struct CourseLesson: Codable, Equatable, Identifiable, Sendable {
    public let n: Int
    public let level: String
    public let title: String
    public let ja: String
    public var items: [String]
    /// Older content has no listening or test. The lesson then opens without them.
    public var listening: [String]?
    public var test: [[CourseSlot]]?
    public var id: Int { n }
}

extension CourseLesson {
    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let test = try? values.decode([[CourseSlot]].self, forKey: .test)
        self.init(n: try values.decode(Int.self, forKey: .n), level: try values.decode(String.self, forKey: .level),
                  title: try values.decode(String.self, forKey: .title), ja: try values.decode(String.self, forKey: .ja),
                  items: try values.decode([String].self, forKey: .items), listening: try? values.decode([String].self, forKey: .listening),
                  test: test?.allSatisfy { $0.allSatisfy(\.valid) } == true ? test : nil)
    }
}

public struct CoursePlace: Codable, Equatable, Sendable {
    public var lesson: Int?
    public var held: Int?

    public init(lesson: Int? = nil, held: Int? = nil) {
        self.lesson = lesson
        self.held = held
    }
}

/// Keys are entry ids.
public struct CourseProgress: Sendable {
    public var learned: Set<String> = []
    public var firstAt: [String: Int64] = [:]
}

/// Same rules as course.ts on the web; course-cases.json checks both.
public enum Course {
    public static func progress(_ entries: [KnowledgeEntry], _ units: [MemoryProjection.Unit], known: Set<String>) -> CourseProgress {
        var result = CourseProgress()
        let first = Dictionary(units.compactMap { unit in
            unit.history.first(where: \.applied)?.atMs.map { (unit.memoryUnitId, $0) }
        }, uniquingKeysWith: { old, _ in old })
        for entry in entries {
            let at = entry.senses.compactMap { first[$0.unitId] }.min()
            if let at { result.firstAt[entry.id] = at }
            if at != nil || known.contains(entry.id) { result.learned.insert(entry.id) }
        }
        return result
    }

    public static func percent(_ items: [String], _ learned: Set<String>) -> Int {
        items.isEmpty ? 0 : items.count(where: learned.contains) * 100 / items.count
    }

    static func finished(_ lesson: CourseLesson, _ progress: CourseProgress) -> Bool {
        lesson.items.allSatisfy(progress.learned.contains)
    }

    public static func current(_ lessons: [CourseLesson], _ progress: CourseProgress, chosen: Int?) -> CourseLesson? {
        let newest = progress.firstAt.values.max()
        let from = lessons.firstIndex { $0.n == chosen }
            ?? newest.flatMap { at in lessons.firstIndex { $0.items.contains { progress.firstAt[$0] == at } } } ?? 0
        return (lessons[from...] + lessons[..<from]).first { !finished($0, progress) }
    }

    public static func held(_ lessons: [CourseLesson], _ progress: CourseProgress, held: Int?, current: Int? = nil) -> CourseLesson? {
        lessons.first { $0.n == held && held != current && !finished($0, progress) }
    }

    public static func jump(_ place: CoursePlace, _ lessons: [CourseLesson], _ progress: CourseProgress, to n: Int) -> CoursePlace {
        guard let target = lessons.first(where: { $0.n == n }), !finished(target, progress) else { return place }
        let leaving = current(lessons, progress, chosen: place.lesson)
        let started = leaving.map { leaving in
            leaving.n != n && (lessons.contains { $0.n == place.lesson } || leaving.items.contains(where: progress.learned.contains))
        } ?? false
        let kept = held(lessons, progress, held: place.held)?.n ?? (started ? leaving?.n : nil)
        return CoursePlace(lesson: n, held: kept == n ? nil : kept)
    }
}

public enum CoursePick: Equatable, Sendable {
    /// `fill` tops the session up with new cards when the content has no lessons to take them from.
    case due(limit: Int, only: String?, fill: String?)
    case lesson(CourseLesson, CourseSplit)
    case items([String])
    case check(CourseLesson)
}

public extension KnowledgePack {
    func cards(_ pick: CoursePick, units: [MemoryProjection.Unit], known: Set<String>, now: Date) -> [Exercise] {
        let learned = Course.progress(entries, units, known: known).learned
        func cards(_ entries: [KnowledgeEntry]) -> [Exercise] {
            KnowledgePack(schemaVersion: schemaVersion, version: version, entries: entries, invalidQuestionRevisions: nil).flashcards()
        }
        let byId = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { old, _ in old })
        let lesson: CourseLesson
        switch pick {
        case let .due(limit, only, fill):
            let nowMs = Int64(now.timeIntervalSince1970 * 1000)
            let dueAt = Dictionary(units.compactMap { unit in
                unit.card.flatMap { $0.dueMs <= nowMs ? (unit.memoryUnitId, $0.dueMs) : nil }
            }, uniquingKeysWith: { old, _ in old })
            // Swift's sort promises no stable order, so equal times fall back to the content order.
            let source = only.map { kind in cards(entries.filter { $0.kind == kind }) } ?? flashcards()
            let due = source.enumerated().compactMap { index, card in dueAt[card.question.unitId].map { (at: $0, index: index, card: card) } }
                .sorted { ($0.at, $0.index) < ($1.at, $1.index) }.map(\.card)
            let fresh = fill.map { level in cards(entries.filter { $0.level == level && !learned.contains($0.id) }) } ?? []
            return Array((due + fresh).prefix(limit))
        case let .items(ids):
            var seen: Set<String> = []
            return cards(ids.filter { seen.insert($0).inserted }.compactMap { byId[$0] })
        case let .lesson(value, _), let .check(value): lesson = value
        }
        let items = lesson.items.compactMap { byId[$0] }
        guard case let .lesson(_, count) = pick else {
            return items.shuffled().prefix(10).compactMap { cards([$0]).first }
        }
        let fresh = items.filter { !learned.contains($0.id) }
        return cards([("vocabulary", count.words), ("kanji", count.kanji), ("grammar", count.grammar)].flatMap { kind, count in
            fresh.filter { $0.kind == kind }.prefix(count)
        })
    }
}
