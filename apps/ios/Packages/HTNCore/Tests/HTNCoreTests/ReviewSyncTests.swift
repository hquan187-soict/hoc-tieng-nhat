import Foundation
import SQLite3
@testable import HTNCore
import Testing

private struct Fixture: Decodable {
    let events: [SyncReviewEvent]
    let ack: SyncAck
    let page: SyncPullPage
    let snapshot: SyncSnapshot

    static func load() throws -> Fixture {
        try JSONDecoder().decode(Fixture.self, from: data("sync-v1.json"))
    }

    static func data(_ name: String) throws -> Data {
        var directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while directory.path != "/" {
            let url = directory.appendingPathComponent("packages/contracts/fixtures/" + name)
            if FileManager.default.fileExists(atPath: url.path) {
                return try Data(contentsOf: url)
            }
            directory.deleteLastPathComponent()
        }
        throw CocoaError(.fileNoSuchFile)
    }
}

@Test func readsCommittedLegacyClocks() throws {
    let clocks = try JSONDecoder().decode([String: Int64].self, from: Fixture.data("review-clock.json"))
    let root = try #require(JSONSerialization.jsonObject(with: Fixture.data("sync-v1.json")) as? [String: Any])
    var event = try #require((root["events"] as? [[String: Any]])?.first)
    for (occurredAt, milliseconds) in clocks {
        event["occurredAt"] = occurredAt
        let decoded = try JSONDecoder().decode(SyncReviewEvent.self, from: JSONSerialization.data(withJSONObject: event))
        #expect(decoded.occurredAt == occurredAt)
        #expect(decoded.occurredAtMs == milliseconds)
    }
}

private enum RevokedReadCase: CaseIterable {
    case pushDenied, emptyPull, emptySnapshot
}

@Test(arguments: RevokedReadCase.allCases)
private func revokedSessionPreservesLocalReviewAndHistory(_ scenario: RevokedReadCase) async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let file = directory.appendingPathComponent("sync.sqlite")
    let store = try SQLiteSyncStore(url: file)
    let session = try await store.activate(ownerId: accountA)
    var expectedEvent = fixture.events[1]
    expectedEvent.deviceSequence = try await store.read(session).nextSequence
    let event = expectedEvent
    if scenario != .emptyPull { try await store.apply(fixture.page, in: session) }
    if scenario == .pushDenied { try await store.enqueue(event, in: session) }
    let before = try await store.read(session)
    let client = OwnerClient(origin: URL(string: "http://127.0.0.1:8787")!) { request in
        let url = try #require(request.url)
        if scenario == .pushDenied {
            #expect(url.lastPathComponent == "push")
            return (Data(#"{"code":"FORBIDDEN"}"#.utf8), 403)
        }
        if scenario == .emptySnapshot && url.lastPathComponent == "pull" {
            #expect(url.query == before.cursor.map { "cursor=\($0)" })
            return (Data(#"{"code":"CURSOR_EXPIRED"}"#.utf8), 410)
        }
        // Save the next review while the read request is in flight.
        try await store.enqueue(event, in: session)
        if scenario == .emptySnapshot {
            #expect(url.lastPathComponent == "snapshot")
            return (Data(#"{"schemaVersion":1,"changes":[],"cursor":null}"#.utf8), 200)
        }
        #expect(url.lastPathComponent == "pull")
        #expect(url.query == "retained=true")
        return (Data(#"{"schemaVersion":1,"changes":[],"fromCursor":null,"nextCursor":null,"hasMore":false}"#.utf8), 200)
    }
    let owner = OwnerSession(ownerId: try #require(UUID(uuidString: accountA)), accessToken: "test-session")
    switch scenario {
    case .pushDenied:
        await #expect(throws: OwnerRequestError(status: 403, code: "FORBIDDEN")) {
            try await client.synchronize(store: store, in: session, using: owner)
        }
    case .emptyPull:
        try await client.synchronize(store: store, in: session, using: owner)
    case .emptySnapshot:
        await #expect(throws: SyncStoreError.invalidJournal) {
            try await client.synchronize(store: store, in: session, using: owner)
        }
    }
    let reopened = try SQLiteSyncStore(url: file)
    let after = try await reopened.read(session)
    #expect(after.pending.map(\.event) == [event])
    #expect(after.cursor == before.cursor)
    #expect(after.journal == before.journal)
    #expect(after.deviceId == before.deviceId)
    #expect(after.nextSequence == event.deviceSequence + 1)
}

@Test func oversizedSnapshotResumesRetainedPullWithoutChangingOutbox() async throws {
    let fixture = try Fixture.load()
    let root = try #require(JSONSerialization.jsonObject(with: Fixture.data("sync-v1.json")) as? [String: Any])
    let ack = try JSONSerialization.data(withJSONObject: #require(root["ack"]))
    let page = try JSONSerialization.data(withJSONObject: [
        "schemaVersion": 1, "fromCursor": try #require(fixture.page.nextCursor),
        "nextCursor": try #require(fixture.snapshot.cursor), "hasMore": false,
        "changes": try JSONSerialization.jsonObject(with: JSONEncoder().encode(Array(fixture.snapshot.changes.suffix(1)))),
    ])
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SQLiteSyncStore(url: directory.appendingPathComponent("sync.sqlite"))
    let session = try await store.activate(ownerId: accountA)
    try await store.apply(fixture.page, in: session)
    for event in fixture.events { try await store.enqueue(event, in: session) }

    let client = OwnerClient(origin: URL(string: "http://127.0.0.1:8787")!) { request in
        let url = try #require(request.url)
        switch url.lastPathComponent {
        case "push": return (ack, 200)
        case "snapshot": return (Data(#"{"code":"SNAPSHOT_UNAVAILABLE"}"#.utf8), 503)
        default:
            if url.query?.contains("retained=true") == true {
                #expect(url.query?.contains("cursor=\(fixture.page.nextCursor!)") == true)
                return (page, 200)
            }
            return (Data(#"{"code":"CURSOR_EXPIRED"}"#.utf8), 410)
        }
    }
    let owner = OwnerSession(ownerId: try #require(UUID(uuidString: accountA)), accessToken: "test-session")
    try await client.synchronize(store: store, in: session, using: owner)
    let state = try await store.read(session)
    #expect(state.cursor == fixture.snapshot.cursor)
    #expect(state.pending.first?.event == fixture.events[1])
    #expect(state.pending.first?.rejection == .conflict)
}

private let accountA = "10000000-0000-4000-8000-000000000001"
private let accountB = "10000000-0000-4000-8000-000000000002"

private func fixtureDirectory() throws -> URL {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("htn-sync-\(UUID())")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    return directory
}

@Test func invalidatedExerciseScoreInputSurvivesPullAndSQLiteReopen() async throws {
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let url = directory.appendingPathComponent("sync.sqlite")
    let store = try SQLiteSyncStore(url: url)
    let session = try await store.activate(ownerId: accountA)
    let fixture = try #require(JSONSerialization.jsonObject(with: Fixture.data("sync-v1.json")) as? [String: Any])
    let snapshot = try #require(fixture["snapshot"] as? [String: Any])
    var changes = try #require(snapshot["changes"] as? [[String: Any]])
    let revisions = ["p06-2-bad", "p06-2-control"]
    var ids: [String] = []
    for index in changes.indices {
        var change = try #require(changes[index]["change"] as? [String: Any])
        var event = try #require(change["event"] as? [String: Any])
        ids.append(try #require(event["eventId"] as? String))
        event["questionRevisionId"] = revisions[index]
        change["event"] = event
        changes[index]["change"] = change
    }
    let tail = try #require(changes.last?["cursor"] as? String)
    let data = try JSONSerialization.data(withJSONObject: ["schemaVersion": 1, "cursor": tail, "changes": changes])
    try await store.install(JSONDecoder().decode(SyncSnapshot.self, from: data), from: nil, in: session)
    #expect(try await store.read(session).invalidatedExerciseRevisions.isEmpty)
    let markers: [[String: Any]] = [
        ["changeId": UUID().uuidString, "previousCursor": tail, "cursor": "correction",
         "change": ["type": "review.invalidated", "targetEventId": ids[0], "reason": "content_error"]],
        ["changeId": UUID().uuidString, "previousCursor": "correction", "cursor": "undo",
         "change": ["type": "review.invalidated", "targetEventId": ids[1], "reason": "undo"]]
    ]
    let page = try JSONSerialization.data(withJSONObject: [
        "schemaVersion": 1, "fromCursor": tail, "nextCursor": "undo", "changes": markers, "hasMore": false
    ])
    try await store.apply(JSONDecoder().decode(SyncPullPage.self, from: page), in: session)
    let reopened = try SQLiteSyncStore(url: url)
    let saved = try await reopened.read(session)
    #expect(saved.invalidatedExerciseRevisions == [revisions[0]])
    #expect(revisions.filter { !saved.invalidatedExerciseRevisions.contains($0) } == [revisions[1]])
    #expect(saved.journal.compactMap(\.change.event).map(\.eventId) == ids)
}

@Test func undoReplayFromSavedSQLiteCursorMatchesFullReplay() async throws {
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let url = directory.appendingPathComponent("sync.sqlite")
    let deviceId = UUID().uuidString.lowercased()
    let cursors = ["a", "c", "b", "undo-b"]
    let reviews = [
        ("fixture-unit", "2026-01-01T12:00:00Z"),
        ("fixture-unit-v2", "2026-01-01T13:00:00Z"),
        ("fixture-unit", "2026-01-02T12:00:00Z")
    ].enumerated().map { index, fixture -> SyncReviewEvent in
        var event = SyncReviewEvent(eventId: UUID().uuidString.lowercased(), memoryUnitId: fixture.0,
            occurredAt: fixture.1, schedulerConfigId: MemoryEngine.defaultConfigId,
            contentVersion: 2, outcome: .correctIndependent, rating: 3, mode: .recall)
        event.deviceSequence = index + 1
        return event
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    var changes: [[String: Any]] = try reviews.map { event in
        ["type": "review.completed", "deviceId": deviceId,
         "event": try JSONSerialization.jsonObject(with: encoder.encode(event))]
    }
    changes.append(["type": "review.invalidated", "targetEventId": reviews[2].eventId, "reason": "undo"])
    let entries: [[String: Any]] = changes.enumerated().map { index, change in
        ["changeId": UUID().uuidString.lowercased(), "cursor": cursors[index],
         "previousCursor": index == 0 ? NSNull() : cursors[index - 1] as Any, "change": change]
    }
    let decoder = JSONDecoder()
    let snapshot = try decoder.decode(SyncSnapshot.self, from: JSONSerialization.data(withJSONObject: [
        "schemaVersion": 1, "cursor": cursors[3], "changes": entries
    ]))
    let beforeUndo = SyncPullPage(schemaVersion: 1, fromCursor: nil, nextCursor: cursors[2],
                                  changes: Array(snapshot.changes.prefix(3)), hasMore: true)
    let undo = SyncPullPage(schemaVersion: 1, fromCursor: cursors[2], nextCursor: cursors[3],
                            changes: Array(snapshot.changes.suffix(1)), hasMore: false)
    let session: SyncSession
    weak var writer: SQLiteSyncStore?
    do {
        let store = try SQLiteSyncStore(url: url)
        writer = store
        session = try await store.activate(ownerId: accountA)
        try await store.apply(beforeUndo, in: session)
    }
    #expect(writer == nil)

    let reopened = try SQLiteSyncStore(url: url)
    #expect(try await reopened.resumeLocal() == session)
    let checkpoint = try await reopened.read(session)
    #expect(checkpoint.cursor == cursors[2])
    #expect(checkpoint.journal == beforeUndo.changes)
    #expect(checkpoint.pending.isEmpty)
    let previewAtMs: Int64 = 1768046400000
    let baseline = try MemoryEngine.replay(Array(checkpoint.journal.prefix(2)), previewAtMs: previewAtMs)
    let withB = try MemoryEngine.replay(checkpoint.journal, previewAtMs: previewAtMs)
    #expect(withB.units.first?.card?.dueMs == 1767960000000)
    #expect(withB.units.first?.card?.reps == 2)

    try await reopened.apply(undo, in: session)
    let saved = try await reopened.read(session)
    #expect(saved.cursor == snapshot.cursor)
    #expect(saved.journal == snapshot.changes)
    #expect(saved.pending.isEmpty)
    let resumed = try MemoryEngine.replay(saved.journal, previewAtMs: previewAtMs)
    let full = try MemoryEngine.replay(snapshot.changes, previewAtMs: previewAtMs)
    #expect(try encoder.encode(resumed) == encoder.encode(full))
    let target = try #require(resumed.units.first)
    let onlyA = try #require(baseline.units.first)
    #expect(target.card == onlyA.card)
    #expect(target.card?.dueMs == 1767269400000)
    #expect(target.card?.reps == 1)
    #expect(try encoder.encode(target.preview) == encoder.encode(onlyA.preview))
    #expect(try encoder.encode(target.evidence) == encoder.encode(onlyA.evidence))
    #expect(target.history.map(\.eventId) == [reviews[0].eventId, reviews[2].eventId])
    #expect(target.history.map(\.applied) == [true, false])
    #expect(target.history.map(\.invalidated) == [nil, "undo"])
    #expect(resumed.units.count == 2)
    #expect(resumed.units.last?.memoryUnitId == "fixture-unit-v2")
    #expect(try encoder.encode(resumed.units.last) == encoder.encode(baseline.units.last))
}

@Test func opensP02SQLiteAndPreservesStoredReviewsWhenVersionIsUnsupported() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let url = directory.appendingPathComponent("sync.sqlite")
    let historical = try #require(JSONSerialization.jsonObject(with: Fixture.data("sync-v1.json")) as? [String: Any])
    let page = try #require(historical["page"] as? [String: Any])
    let events = try #require(historical["events"] as? [[String: Any]])
    let device = "10000000-0000-4000-8000-000000000004"
    let oldSession = SyncSession(ownerId: accountA, sessionId: UUID())
    let values: [String: Any] = [
        "account/" + accountA: ["deviceId": device, "nextSequence": 3, "pending": [["event": events[1]]],
                              "cursor": try #require(page["nextCursor"]), "journal": try #require(page["changes"])],
        "current-session": ["ownerId": oldSession.ownerId, "sessionId": oldSession.sessionId.uuidString]
    ]
    var handle: OpaquePointer?
    try #require(sqlite3_open(url.path, &handle) == SQLITE_OK)
    do {
        defer { sqlite3_close(handle) }
        try #require(sqlite3_exec(handle, "CREATE TABLE sync_state (key TEXT PRIMARY KEY, value BLOB NOT NULL)",
                                 nil, nil, nil) == SQLITE_OK)
        for (key, value) in values {
            let hex = try JSONSerialization.data(withJSONObject: value).map { String(format: "%02x", $0) }.joined()
            try #require(sqlite3_exec(handle, "INSERT INTO sync_state VALUES ('\(key)', X'\(hex)')",
                                     nil, nil, nil) == SQLITE_OK)
        }
    }

    let store = try SQLiteSyncStore(url: url)
    let session = try await store.resumeLocal()
    #expect(session == oldSession)
    let before = try await store.read(session)
    #expect(before.pending.map(\.event) == [fixture.events[1]])
    #expect(before.cursor == fixture.page.nextCursor)
    #expect(before.journal.count == 1)
    let future = try JSONDecoder().decode(SyncPullPage.self, from: JSONSerialization.data(withJSONObject: [
        "schemaVersion": 99, "fromCursor": try #require(before.cursor), "nextCursor": try #require(before.cursor),
        "changes": [], "hasMore": false
    ]))
    await #expect(throws: SyncStoreError.invalidJournal) { try await store.apply(future, in: session) }
    let reopened = try SQLiteSyncStore(url: url)
    let after = try await reopened.read(session)
    #expect(after.deviceId == device)
    #expect(after.nextSequence == 3)
    #expect(after.pending == before.pending)
    #expect(after.cursor == before.cursor)
    #expect(after.journal == before.journal)
    #expect(try await reopened.batch(session)?.events == [fixture.events[1]])
}

@Test func sharedFixtureSurvivesSQLiteReopenAndLostAcknowledgement() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let url = directory.appendingPathComponent("sync.sqlite")
    let store = try SQLiteSyncStore(url: url)
    let session = try await store.activate(ownerId: accountA)
    for event in fixture.events { try await store.enqueue(event, in: session) }

    let reopened = try SQLiteSyncStore(url: url)
    let batch = try #require(await reopened.batch(session))
    #expect(batch.events == fixture.events)
    try await reopened.acknowledge(fixture.ack, for: batch, in: session)
    let pending = try await store.read(session)
    #expect(pending.pending.map(\.event) == [fixture.events[1]])
    #expect(pending.pending.first?.rejection == .conflict)
    #expect(pending.cursor == nil)
}

@Test func snapshotContinuesTheCatalogJournalAndKeepsPendingEvents() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SQLiteSyncStore(url: directory.appendingPathComponent("sync.sqlite"))
    let session = try await store.activate(ownerId: accountA)
    try await store.enqueue(fixture.events[0], in: session)
    try await store.apply(fixture.page, in: session)
    await #expect(throws: SyncStoreError.staleResponse) {
        try await store.apply(fixture.page, in: session)
    }
    await #expect(throws: SyncStoreError.staleResponse) {
        try await store.install(fixture.snapshot, from: nil, in: session)
    }
    try await store.install(fixture.snapshot, from: fixture.page.nextCursor, in: session)
    let state = try await store.read(session)
    #expect(state.cursor == fixture.snapshot.cursor)
    #expect(state.pending.map(\.event) == [fixture.events[0]])
    #expect(state.journal.first?.change.event?.memoryUnitId == "unit-vocab-production")
}

@Test func logoutIsolatesAccountsAndRejectsAnOldResponse() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SQLiteSyncStore(url: directory.appendingPathComponent("sync.sqlite"))
    let old = try await store.activate(ownerId: accountA)
    try await store.enqueue(fixture.events[0], in: old)
    try await store.logout(old)
    let other = try await store.activate(ownerId: accountB)
    #expect(try await store.read(other).pending.isEmpty)
    await #expect(throws: SyncStoreError.inactiveSession) {
        try await store.apply(fixture.page, in: old)
    }
    let resumed = try await store.activate(ownerId: accountA)
    #expect(try await store.read(resumed).pending.count == 1)
}

@Test func convertsOnlyValidAckPartitionsAndPreservesExplicitNull() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SQLiteSyncStore(url: directory.appendingPathComponent("sync.sqlite"))
    let session = try await store.activate(ownerId: accountA)
    for event in fixture.events { try await store.enqueue(event, in: session) }
    let batch = try #require(await store.batch(session))
    let events = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(batch.events)) as? [[String: Any]])
    #expect(events[1]["rating"] is NSNull)
    let partial = Data(#"{"accepted":[],"duplicates":[],"rejected":[]}"#.utf8)
    let ack = try JSONDecoder().decode(SyncAck.self, from: partial)
    await #expect(throws: SyncStoreError.invalidAcknowledgement) {
        try await store.acknowledge(ack, for: batch, in: session)
    }
    #expect(try await store.read(session).pending.count == 2)
}

@Test func guestImportRetriesOriginalDeviceAndEventAfterAccountSwitch() async throws {
    let fixture = try Fixture.load()
    let directory = try fixtureDirectory()
    defer { try? FileManager.default.removeItem(at: directory) }
    let url = directory.appendingPathComponent("sync.sqlite")
    let store = try SQLiteSyncStore(url: url)
    let guest = try await store.activateGuest()
    let original = try await store.enqueue(fixture.events[0], in: guest)
    let owner = try await store.activate(ownerId: accountA)
    let firstAttempt = try #require(await store.guestBatch(for: owner))
    #expect(firstAttempt.events == [original])
    try await store.logout(owner)

    let reopened = try SQLiteSyncStore(url: url)
    let other = try await reopened.activate(ownerId: accountB)
    #expect(try await reopened.guestBatch(for: other) == nil)
    let resumed = try await reopened.activate(ownerId: accountA)
    let retry = try #require(await reopened.guestBatch(for: resumed))
    #expect(retry.deviceId == firstAttempt.deviceId)
    #expect(retry.events == firstAttempt.events)
    let body = try JSONEncoder().encode(["accepted": [], "duplicates": [original.eventId], "rejected": []])
    let duplicate = try JSONDecoder().decode(SyncAck.self, from: body)
    try await reopened.acknowledgeGuest(duplicate, for: retry, in: resumed)
    #expect(try await reopened.guestBatch(for: resumed) == nil)
}
