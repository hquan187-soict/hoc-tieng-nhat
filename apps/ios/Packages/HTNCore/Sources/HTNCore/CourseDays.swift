import Foundation

public struct CourseCount: Equatable, Sendable {
    public var done: Int
    public var total: Int
}

/// New items by part of the lesson.
public struct CourseSplit: Codable, Equatable, Sendable {
    public var words: Int
    public var kanji: Int
    public var grammar: Int
    public var total: Int { words + kanji + grammar }

    public init(words: Int = 0, kanji: Int = 0, grammar: Int = 0) {
        self.words = words
        self.kanji = kanji
        self.grammar = grammar
    }

    init(_ entries: [KnowledgeEntry]) {
        func count(_ kind: String) -> Int { entries.count { $0.kind == kind } }
        self.init(words: count("vocabulary"), kanji: count("kanji"), grammar: count("grammar"))
    }

    /// Keeps a place for grammar and a quarter for kanji, then fills up with words. A part that runs out leaves its places to the others.
    static func plan(cap: Int, done: CourseSplit, left: CourseSplit) -> CourseSplit {
        let grammarKeep = cap >= 2 && done.grammar + left.grammar > 0 ? 1 : 0
        let kanjiKeep = min(cap / 4, done.kanji + left.kanji)
        func fill(_ part: KeyPath<CourseSplit, Int>, _ room: Int) -> Int { max(done[keyPath: part], min(room, done[keyPath: part] + left[keyPath: part])) }
        let words = fill(\.words, cap - grammarKeep - kanjiKeep)
        let kanji = fill(\.kanji, cap - words - grammarKeep)
        return CourseSplit(words: words, kanji: kanji, grammar: fill(\.grammar, cap - words - kanji))
    }
}

/// Same rules as days.ts on the web; course-cases.json checks both.
public struct CourseDays: Equatable, Sendable {
    public struct Yesterday: Equatable, Sendable {
        public var lesson: CourseLesson?
        public var fresh: [String]
        public var reviewed: Int
        public var forgotten: Int
        /// Start of the last day before today with a review.
        public var lastStudied: Date?
    }

    public struct Today: Equatable, Sendable {
        public var review: CourseCount
        public var again: Int
        public var words: CourseCount
        public var kanji: CourseCount
        public var grammar: CourseCount
    }

    public struct Tomorrow: Equatable, Sendable {
        public var due: Int
        public var fresh: Int
        public var lesson: CourseLesson?
    }

    public var yesterday: Yesterday
    public var today: Today
    public var tomorrow: Tomorrow

    public static func make(lessons: [CourseLesson], entries: [KnowledgeEntry], units: [MemoryProjection.Unit], progress: CourseProgress,
                            lesson: CourseLesson?, newCap: Int, now: Date, calendar: Calendar) -> CourseDays {
        let start = calendar.startOfDay(for: now)
        func startMs(_ offset: Int) -> Int64 {
            Int64(calendar.startOfDay(for: calendar.date(byAdding: .day, value: offset, to: start)!).timeIntervalSince1970 * 1000)
        }
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        let today = startMs(0)..<startMs(1)
        let before = startMs(-1)..<startMs(0)
        let afterTomorrow = startMs(2)
        let entryOf = Dictionary(entries.flatMap { entry in entry.senses.map { ($0.unitId, entry.id) } }, uniquingKeysWith: { _, new in new })

        var yesterdayIds: Set<String> = []
        var reviewed = 0, forgotten = 0, again = 0, due = 0
        var lastStudied: Int64?
        var review = CourseCount(done: 0, total: 0)
        for unit in units {
            let rows = unit.history.filter(\.applied).compactMap { row in row.atMs.map { (at: $0, outcome: row.outcome) } }
            guard let card = unit.card, let first = rows.first else { continue }
            let old = rows.filter { before.contains($0.at) }
            if !old.isEmpty {
                reviewed += 1
                if old.contains(where: { $0.outcome == .incorrect }) { forgotten += 1 }
                if let id = entryOf[unit.memoryUnitId] { yesterdayIds.insert(id) }
            }
            if let last = rows.lazy.map(\.at).filter({ $0 < today.lowerBound }).max() { lastStudied = max(lastStudied ?? last, last) }

            let waiting = card.dueMs <= nowMs
            if !waiting && card.dueMs < afterTomorrow { due += 1 }
            if today.contains(first.at) {
                if waiting { again += 1 }
            } else if waiting {
                review.total += 1
            } else if rows.contains(where: { today.contains($0.at) }) {
                review.done += 1
                review.total += 1
            }
        }

        func firstOn(_ day: Range<Int64>) -> [KnowledgeEntry] {
            entries.filter { progress.firstAt[$0.id].map(day.contains) ?? false }
        }
        var studied: (lesson: CourseLesson?, count: Int) = (nil, 0)
        for item in lessons {
            let count = item.items.count(where: yesterdayIds.contains)
            if count > studied.count { studied = (item, count) }
        }

        let done = CourseSplit(firstOn(today))
        let left = CourseSplit.unlearned(lesson, entries, progress)
        let total = CourseSplit.plan(cap: newCap, done: done, left: left)

        // Tomorrow assumes that today's new items get done.
        var rest = left.total - (total.total - done.total)
        var next = lesson
        if let lesson, rest <= 0 {
            var after = progress
            after.learned.formUnion(lesson.items)
            next = Course.current(lessons, after, chosen: lesson.n)
            rest = next?.items.count { !progress.learned.contains($0) } ?? 0
        }
        return CourseDays(
            yesterday: .init(lesson: studied.lesson, fresh: firstOn(before).prefix(5).map(\.text), reviewed: reviewed, forgotten: forgotten,
                             lastStudied: lastStudied.map { calendar.startOfDay(for: Date(timeIntervalSince1970: Double($0) / 1000)) }),
            today: .init(review: review, again: again, words: .init(done: done.words, total: total.words),
                         kanji: .init(done: done.kanji, total: total.kanji), grammar: .init(done: done.grammar, total: total.grammar)),
            tomorrow: .init(due: due, fresh: min(newCap, rest), lesson: next))
    }
}

extension CourseSplit {
    public static func unlearned(_ lesson: CourseLesson?, _ entries: [KnowledgeEntry], _ progress: CourseProgress) -> CourseSplit {
        let items = Set(lesson?.items ?? []).subtracting(progress.learned)
        return CourseSplit(entries.filter { items.contains($0.id) })
    }
}

public enum NewItems: String, Codable, Sendable {
    case all, words, kanji, grammar

    /// The kind of entry, nil for all of them.
    public var kind: String? {
        switch self {
        case .all: nil
        case .words: "vocabulary"
        case .kanji: "kanji"
        case .grammar: "grammar"
        }
    }
}

public extension CourseDays.Today {
    /// What the next session takes: the rest of today's items, or one more full batch when today is done.
    func batch(newCap: Int, left: CourseSplit, only: NewItems) -> CourseSplit {
        let rest = CourseSplit(words: words.total - words.done, kanji: kanji.total - kanji.done, grammar: grammar.total - grammar.done)
        let cap = newCap == 0 ? 8 : newCap
        return switch only {
        case .all: rest.total > 0 ? rest : CourseSplit.plan(cap: cap, done: CourseSplit(), left: left)
        case .words: CourseSplit(words: rest.words > 0 ? rest.words : cap)
        case .kanji: CourseSplit(kanji: rest.kanji > 0 ? rest.kanji : 4)
        case .grammar: CourseSplit(grammar: rest.grammar > 0 ? rest.grammar : 2)
        }
    }
}
