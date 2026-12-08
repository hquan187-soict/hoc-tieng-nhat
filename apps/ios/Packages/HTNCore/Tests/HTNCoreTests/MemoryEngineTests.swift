import Foundation
import FSRS
@testable import HTNCore
import Testing

private struct Check: Decodable {
    let dueMs: Int64
    let state: Int
    let learningStep: Int
    let stability: Double
    let difficulty: Double
    let appliedIds: [String]?
}

private struct Step: Decodable {
    let grade: String
    let atMs: Int64
    let expected: Check?
}

private struct Vector: Decodable {
    struct Series: Decodable { let events: [Step] }
    struct Replay: Decodable {
        struct Event: Decodable {
            let id: String
            let type: String
            let target: String?
            let grade: String?
            let atMs: Int64
        }
        let events: [Event]
        let validIds: [String]
        let expected: Check
    }

    let weights: [Double]
    let desiredRetention: Double
    let cases: [Series]
    let replay: Replay
}

private struct CalendarVector: Decodable {
    let events: [Step]
    let expected: Check
}

private struct ReplayVector: Decodable {
    let snapshot: SyncSnapshot
    let expected: [String: Check]
    let previewAtMs: Int64
}

private func fixture(_ name: String) throws -> Data {
    var directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    while directory.path != "/" {
        let url = directory.appendingPathComponent("packages/fsrs/fixtures/" + name)
        if FileManager.default.fileExists(atPath: url.path) { return try Data(contentsOf: url) }
        directory.deleteLastPathComponent()
    }
    throw CocoaError(.fileNoSuchFile)
}

private func compare(_ card: MemoryProjection.CardView, _ reference: Check) {
    #expect(card.dueMs == reference.dueMs)
    #expect(card.state == reference.state)
    #expect(card.learningStep == reference.learningStep)
    for (actual, expected) in [(card.stability, reference.stability), (card.difficulty, reference.difficulty)] {
        #expect(actual.isFinite)
        #expect(abs(actual - expected) <= max(1e-8, abs(expected) * 1e-6))
    }
}

private func date(_ milliseconds: Int64) -> Date {
    Date(timeIntervalSince1970: Double(milliseconds) / 1000)
}

private let grades: [String: Rating] = ["Again": .again, "Hard": .hard, "Good": .good, "Easy": .easy]

@Test func matchesSharedV6IntervalBoundaries() throws {
    struct Interval: Decodable {
        let retention: Double
        let weights: [Double]?
        let events: [Step]
        let delayDays: Int64
        let stability: Double?
    }
    let vectors = try JSONDecoder().decode([Interval].self, from: fixture("interval-contract.json"))
    for vector in vectors {
        let fsrs = MemoryEngine.scheduler(retention: vector.retention, weights: vector.weights ?? FSRSDefaults.defaultWv6)
        var card = FSRSDefaults().createEmptyCard(now: date(try #require(vector.events.first).atMs))
        for event in vector.events {
            card = try fsrs.next(card: card, now: date(event.atMs), grade: try #require(grades[event.grade])).card
        }
        #expect(MemoryProjection.CardView(card).dueMs == (try #require(vector.events.last)).atMs + vector.delayDays * 86_400_000)
        if let stability = vector.stability { #expect(card.stability == stability) }
    }
}

@Test func productionSchedulerMatchesSP04VectorsAndUtcCalendarDay() throws {
    let vector = try JSONDecoder().decode(Vector.self, from: fixture("golden-vectors.json"))
    #expect(vector.weights == FSRSDefaults.defaultWv6)
    let fsrs = MemoryEngine.scheduler(retention: vector.desiredRetention)
    var checked = 0
    for series in vector.cases {
        var card = FSRSDefaults().createEmptyCard(now: date(try #require(series.events.first).atMs))
        for event in series.events {
            card = try fsrs.next(card: card, now: date(event.atMs), grade: try #require(grades[event.grade])).card
            compare(MemoryProjection.CardView(card), try #require(event.expected))
            checked += 1
        }
    }
    #expect(checked == 14)

    let removed = Set(vector.replay.events.compactMap(\.target))
    let valid = vector.replay.events.filter { ["review", "manual"].contains($0.type) && !removed.contains($0.id) }
        .sorted { $0.atMs == $1.atMs ? $0.id < $1.id : $0.atMs < $1.atMs }
    #expect(valid.map(\.id) == vector.replay.validIds)
    var card = FSRSDefaults().createEmptyCard(now: date(try #require(valid.first).atMs))
    for event in valid {
        card = try fsrs.next(card: card, now: date(event.atMs), grade: try #require(grades[event.grade ?? ""])).card
    }
    compare(MemoryProjection.CardView(card), vector.replay.expected)

    let calendar = try JSONDecoder().decode(CalendarVector.self, from: fixture("calendar-contract.json"))
    card = FSRSDefaults().createEmptyCard(now: date(try #require(calendar.events.first).atMs))
    for event in calendar.events {
        card = try fsrs.next(card: card, now: date(event.atMs), grade: try #require(grades[event.grade])).card
    }
    compare(MemoryProjection.CardView(card), calendar.expected)
}

@Test func sqliteReplayConvergesWithTheReferenceJournalAfterReopen() async throws {
    let vector = try JSONDecoder().decode(ReplayVector.self, from: fixture("replay.json"))
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("htn-memory-\(UUID())")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let url = folder.appendingPathComponent("sync.sqlite")
    let store = try SQLiteSyncStore(url: url)
    let session = try await store.activate(ownerId: "10000000-0000-4000-8000-000000000001")
    try await store.install(vector.snapshot, from: nil, in: session)
    let reopened = try SQLiteSyncStore(url: url)
    let journal = try await reopened.read(session).journal
    let pending = journal.compactMap(\.change.event)
    let projection = try MemoryEngine.replay(journal, pending: pending, previewAtMs: vector.previewAtMs)
    #expect(projection.config.retention == 0.85)
    for unit in projection.units {
        let reference = try #require(vector.expected[unit.memoryUnitId])
        compare(try #require(unit.card), reference)
        #expect(unit.history.filter(\.applied).map(\.eventId) == reference.appliedIds)
        #expect(unit.preview.map(\.rating) == MemoryEngine.allRatings)
    }
    let unit = try #require(projection.units.first)
    #expect(unit.evidence.opportunities == 5)
    #expect(unit.evidence.assisted == 1)
    #expect(unit.evidence.recognition == 1)
    #expect(unit.evidence.rehabilitation == "compare")
    #expect(unit.history.last?.atMs == nil)
    #expect(unit.history.last?.applied == false)
    #expect(unit.history.compactMap(\.invalidated) == ["undo", "content_error"])
    #expect(unit.history.allSatisfy { !$0.pending })
}

@Test func forecastUsesLocalDaysAndLeavesDueDatesUnchanged() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
    let start = try #require(calendar.date(from: DateComponents(year: 2026, month: 3, day: 6, hour: 14)))
    let boundary = try #require(calendar.date(from: DateComponents(year: 2026, month: 3, day: 13)))
    let boundaryMs = Int64(boundary.timeIntervalSince1970 * 1000)
    let due = [Int64(start.timeIntervalSince1970 * 1000) - 172_800_000, boundaryMs - 1, boundaryMs]
    let result = StudyForecast.workload(due: due, now: start, calendar: calendar)
    #expect(result.map(\.days) == [7, 14, 30, 90])
    #expect(result.map(\.count) == [2, 3, 3, 3])
}
