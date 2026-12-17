import Foundation
import Testing
@testable import HTNCore

struct LocalExamChoiceTests {
    private func question(_ version: Int = 7, _ options: [String] = ["A","B","C","D"]) -> Exercise {
        let q = ExerciseQuestion(id: "four", unitId: "fixture-unit", kind: .context, prompt: "fixture",
            answers: ["D"], explanation: "fixture", hints: ["x","y"], choices: options,
            tokens: nil, audio: nil, template: nil)
        return Exercise(question: q, version: version, prompt: q.prompt)
    }

    private func draft(_ answer: String, id: String = UUID().uuidString.lowercased()) -> SyncReviewEvent {
        let item = question()
        return SyncReviewEvent(eventId: id, memoryUnitId: item.question.unitId,
            occurredAt: "2026-12-17T12:00:00.000Z", schedulerConfigId: MemoryEngine.defaultConfigId,
            contentVersion: item.version, outcome: answer.isEmpty ? .skipped : item.grade(answer, hints: 0),
            mode: .recognition, questionRevisionId: item.id)
    }

    private func temporaryDB() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        return dir.appendingPathComponent("test.sqlite")
    }

    @Test func wrongChoicesStayLocalAcrossAckAndPull() async throws {
        let url = try temporaryDB()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = try SQLiteSyncStore(url: url)
        let session = try await store.activate(ownerId: UUID().uuidString)
        let a = draft("A"), b = draft("B")
        for (event, answer) in [(a,"A"), (b,"B")] {
            let choice = try LocalExamChoice(event: event, exercise: question(), answer: answer)
            try await store.saveExam(event, choice: choice, in: session)
        }
        let batch = try #require(await store.batch(session))
        #expect(batch.events.map(\.outcome) == [.incorrect, .incorrect])
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        for (offset, var event) in [a,b].enumerated() {
            event.deviceSequence = offset + 1
            #expect(try encoder.encode(batch.events[offset]) == encoder.encode(event))
        }
        let ack = SyncAck(accepted: [a.eventId,b.eventId], duplicates: [], rejected: [])
        try await store.acknowledge(ack, for: batch, in: session)
        let fresh = try SQLiteSyncStore(url: url)
        let rows = try await fresh.read(session)
        #expect(rows.examChoices?[a.eventId]?.answer(in: question()) == "A")
        #expect(rows.examChoices?[b.eventId]?.answer(in: question()) == "B")
        let entries = batch.events.enumerated().map { i, event in
            SyncJournalEntry(changeId: UUID().uuidString, previousCursor: i == 0 ? nil : "1",
                cursor: String(i + 1), change: .init(type: event.type, deviceId: batch.deviceId,
                event: event, clockSkew: nil, effectiveAtMs: nil, targetEventId: nil, reason: nil,
                configId: nil, retention: nil, weights: nil))
        }
        try await fresh.apply(.init(schemaVersion: 1, fromCursor: nil, nextCursor: "2",
            changes: entries, hasMore: false), in: session)
        let original = try #require(rows.examChoices?[a.eventId])
        try await fresh.saveExam(a, choice: original, in: session)
        let pulled = try await fresh.read(session)
        #expect(pulled.pending.isEmpty && pulled.journal.count == 2)
        #expect(pulled.examChoices == rows.examChoices)
        let conflict = try LocalExamChoice(event: a, exercise: question(), answer: "B")
        await #expect(throws: SyncStoreError.conflictingEvent) {
            try await fresh.saveExam(a, choice: conflict, in: session)
        }
        try await fresh.logout(session)
        let again = try await fresh.activate(ownerId: session.ownerId)
        #expect(try await fresh.read(again).examChoices == nil)
    }

    @Test func explicitSkipOnlyLocalAndScoped() async throws {
        let url = try temporaryDB()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = try SQLiteSyncStore(url: url)
        let session = try await store.activate(ownerId: UUID().uuidString)
        let before = try await store.read(session)
        #expect(before.examChoices == nil)
        let event = draft("")
        let skip = try LocalExamChoice(event: event, exercise: question(), answer: "")
        try await store.saveExam(event, choice: skip, in: session)
        let fresh = try SQLiteSyncStore(url: url)
        try await fresh.saveExam(event, choice: skip, in: session)
        let after = try await fresh.read(session)
        #expect(after.examChoices?.count == 1 && after.examChoices?[event.eventId]?.response == .skipped)
        #expect(after.pending.isEmpty && after.nextSequence == before.nextSequence)
        #expect(try await fresh.batch(session) == nil)
        #expect(try MemoryEngine.replay(after.journal, pending: after.pending.map(\.event)).units.isEmpty)
        let other = try await fresh.activate(ownerId: UUID().uuidString)
        #expect(try await fresh.read(other).examChoices == nil)
    }

    @Test func skipPreservesScheduledCardAndLogoutKeepsOnlyPending() async throws {
        let url = try temporaryDB()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = try SQLiteSyncStore(url: url)
        let session = try await store.activate(ownerId: UUID().uuidString)
        let recall = SyncReviewEvent(eventId: UUID().uuidString, memoryUnitId: question().question.unitId,
            occurredAt: "2026-12-16T12:00:00.000Z", schedulerConfigId: MemoryEngine.defaultConfigId,
            contentVersion: 7, outcome: .correctIndependent, rating: 3, mode: .recall)
        try await store.enqueue(recall, in: session)
        let selected = draft("D")
        let choice = try LocalExamChoice(event: selected, exercise: question(), answer: "D")
        try await store.saveExam(selected, choice: choice, in: session)
        let events = try await store.read(session).pending.map(\.event)
        let before = try #require(MemoryEngine.replay([], pending: events).units.first)
        #expect(before.card != nil)
        let skip = draft("")
        try await store.saveExam(skip, choice: LocalExamChoice(event: skip, exercise: question(), answer: ""), in: session)
        let pending = try await store.read(session).pending.map(\.event)
        let after = try #require(MemoryEngine.replay([], pending: pending).units.first)
        #expect(events == pending)
        #expect(before.card == after.card && before.evidence.recognition == after.evidence.recognition)
        try await store.logout(session)
        let same = try await store.activate(ownerId: session.ownerId)
        let rows = try await store.read(same)
        #expect(rows.examChoices == [selected.eventId: choice])
    }

    @Test func requiresExactOrderVersionAndIndex() throws {
        let event = draft("D")
        let choice = try LocalExamChoice(event: event, exercise: question(), answer: "D")
        #expect(choice.response == .selected(3))
        #expect(choice.answer(in: question()) == "D")
        #expect(choice.answer(in: question(8)) == nil)
        #expect(choice.answer(in: question(7, ["D","A","B","C"])) == nil)
        var json = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(choice)) as? [String: Any])
        json["response"] = ["selected": ["_0": 4]]
        let bad = try JSONDecoder().decode(LocalExamChoice.self, from: JSONSerialization.data(withJSONObject: json))
        #expect(bad.answer(in: question()) == nil)
        #expect(throws: SyncStoreError.invalidEvent) {
            try LocalExamChoice(event: event, exercise: question(), answer: "")
        }
    }

    @Test func legacyAttemptHasNoSelection() async throws {
        let url = try temporaryDB()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = try SQLiteSyncStore(url: url)
        let session = try await store.resumeLocal()
        let event = draft("D")
        try await store.enqueue(event, in: session)
        let fresh = try SQLiteSyncStore(url: url)
        let legacy = try await fresh.read(session)
        #expect(legacy.pending.count == 1 && legacy.examChoices == nil)
        let choice = try LocalExamChoice(event: event, exercise: question(), answer: "D")
        await #expect(throws: SyncStoreError.conflictingEvent) {
            try await fresh.saveExam(event, choice: choice, in: session)
        }
    }
}
