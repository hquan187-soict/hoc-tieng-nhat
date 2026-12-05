import Foundation
import HTNCore
import Testing

private struct Fixture: Decodable {
    let events: [SyncReviewEvent]
    let ack: SyncAck
    let page: SyncPullPage
    let snapshot: SyncSnapshot

    static func load() throws -> Fixture {
        var directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while directory.path != "/" {
            let url = directory.appendingPathComponent("packages/contracts/fixtures/sync-v1.json")
            if FileManager.default.fileExists(atPath: url.path) {
                return try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
            }
            directory.deleteLastPathComponent()
        }
        throw CocoaError(.fileNoSuchFile)
    }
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
