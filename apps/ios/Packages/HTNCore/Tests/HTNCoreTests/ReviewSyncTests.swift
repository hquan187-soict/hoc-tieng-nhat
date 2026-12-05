import Foundation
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
