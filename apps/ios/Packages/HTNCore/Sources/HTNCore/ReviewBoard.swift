import Foundation

/// Same rules as review.ts on the web; course-cases.json checks both.
public struct ReviewBoard: Equatable, Sendable {
    public struct Weak: Equatable, Sendable {
        public let id: String
        public let missed: Int
    }
    public struct Day: Equatable, Sendable {
        public let start: Date
        public var cards = 0
        public var missed = 0
    }

    /// Cards due now for each kind of entry.
    public var due: [String: Int] = [:]
    /// Entries missed at least twice in two weeks, worst first.
    public var weak: [Weak] = []
    /// Cards coming due on each of the next seven days, from tomorrow.
    public var week = Array(repeating: 0, count: 7)
    /// The last seven days, from today.
    public var history: [Day] = []
    public var total: Int { due.values.reduce(0, +) }

    public init(entries: [KnowledgeEntry], units: [MemoryProjection.Unit], now: Date, calendar: Calendar) {
        let today = calendar.startOfDay(for: now)
        func day(_ offset: Int) -> Date { calendar.startOfDay(for: calendar.date(byAdding: .day, value: offset, to: today)!) }
        func ms(_ date: Date) -> Int64 { Int64(date.timeIntervalSince1970 * 1000) }
        let entryOf = Dictionary(entries.flatMap { entry in entry.senses.map { ($0.unitId, entry) } }, uniquingKeysWith: { $1 })
        let ends = (0..<7).map { ms(day($0 + 2)) }
        let past = (0..<7).map { ms(day(-$0))..<ms(day(1 - $0)) }
        let recent = ms(day(-13))
        history = (0..<7).map { Day(start: day(-$0)) }
        var slips: [String: (missed: Int, last: Int64)] = [:]
        for unit in units {
            guard let card = unit.card, let entry = entryOf[unit.memoryUnitId] else { continue }
            if card.dueMs <= ms(now) { due[entry.kind, default: 0] += 1 }
            // Cards due later today join tomorrow, so the first car matches the home page.
            else if let index = ends.firstIndex(where: { card.dueMs < $0 }) { week[index] += 1 }
            let rows = unit.history.filter(\.applied).compactMap { row in row.atMs.map { (at: $0, missed: row.outcome == .incorrect) } }
            for (index, range) in past.enumerated() {
                let that = rows.filter { range.contains($0.at) }
                if !that.isEmpty { history[index].cards += 1 }
                if that.contains(where: \.missed) { history[index].missed += 1 }
            }
            for row in rows where row.missed && row.at >= recent {
                let old = slips[entry.id] ?? (0, 0)
                slips[entry.id] = (old.missed + 1, max(old.last, row.at))
            }
        }
        weak = slips.filter { $0.value.missed > 1 }
            .sorted { ($1.value.missed, $1.value.last, $0.key) < ($0.value.missed, $0.value.last, $1.key) }
            .prefix(3).map { Weak(id: $0.key, missed: $0.value.missed) }
    }
}
