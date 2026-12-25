import Foundation

public struct CourseCount: Equatable, Sendable {
    public var done: Int
    public var total: Int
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

        let grammarIds = Set(entries.lazy.filter { $0.kind == "grammar" }.map(\.id))
        let learnedToday = firstOn(today)
        let doneGrammar = learnedToday.count { grammarIds.contains($0.id) }
        let doneWords = learnedToday.count - doneGrammar
        let left = lesson?.items.filter { !progress.learned.contains($0) } ?? []
        let leftGrammar = left.count(where: grammarIds.contains)
        let leftWords = left.count - leftGrammar
        let reserved = newCap >= 2 && doneGrammar + leftGrammar > 0 ? 1 : 0
        let words = max(doneWords, min(newCap - reserved, doneWords + leftWords))
        let grammar = max(doneGrammar, min(newCap - words, doneGrammar + leftGrammar))

        // Tomorrow assumes that today's new items get done.
        var rest = left.count - (words - doneWords) - (grammar - doneGrammar)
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
            today: .init(review: review, again: again, words: .init(done: doneWords, total: words), grammar: .init(done: doneGrammar, total: grammar)),
            tomorrow: .init(due: due, fresh: min(newCap, rest), lesson: next))
    }
}

public enum NewItems: String, Codable, Sendable { case all, words, grammar }

public extension CourseDays.Today {
    /// What is left of today, or one more round when today is done.
    func batch(newCap: Int, only: NewItems) -> (words: Int, grammar: Int) {
        let left = (words: only == .grammar ? 0 : words.total - words.done, grammar: only == .words ? 0 : grammar.total - grammar.done)
        if left.words + left.grammar > 0 { return left }
        return (only == .grammar ? 0 : (newCap == 0 ? 8 : newCap), only == .words ? 0 : 1)
    }
}
