import CryptoKit
import Foundation
import HTNCore
import Testing

private func fixture(_ path: String) throws -> Data {
    var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    while dir.path != "/" {
        let file = dir.appendingPathComponent(path)
        if FileManager.default.fileExists(atPath: file.path) { return try Data(contentsOf: file) }
        dir.deleteLastPathComponent()
    }
    throw CocoaError(.fileNoSuchFile)
}

private func release(version: Int, generation: Int, altered: Bool = false, wrongDigest: Bool = false) throws -> Data {
    let rows = try #require(JSONSerialization.jsonObject(with: fixture("packages/content/fixtures/release-1.json")) as? [[String: Any]])
    var publicRows = rows.filter { $0["visibility"] as? String == "public" }
    if altered {
        var senses = try #require(publicRows[0]["senses"] as? [[String: String]])
        senses[0]["meaning"] = "Mèo trong tưởng tượng"
        publicRows[0]["senses"] = senses
    }
    let payload = try JSONSerialization.data(withJSONObject: ["schemaVersion": 1, "version": version, "entries": publicRows])
    let digest = SHA256.hash(data: payload).map { String(format: "%02x", $0) }.joined()
    return try JSONSerialization.data(withJSONObject: [
        "schemaVersion": 1, "version": version, "generation": generation, "bytes": payload.count,
        "sha256": wrongDigest ? String(repeating: "0", count: 64) : digest, "payload": String(decoding: payload, as: UTF8.self),
    ])
}

@Test func verifiedContentUpdatesAndRollsBackIndependentlyOfReviewSQLite() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("htn-pack-\(UUID())")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let storeFile = directory.appendingPathComponent("active-content.json")
    let userFile = directory.appendingPathComponent("review-sync.sqlite")
    let reviews = try SQLiteSyncStore(url: userFile)
    let owner = try await reviews.activate(ownerId: "10000000-0000-4000-8000-000000000001")
    let sync = try #require(JSONSerialization.jsonObject(with: fixture("packages/contracts/fixtures/sync-v1.json")) as? [String: Any])
    let data = try JSONSerialization.data(withJSONObject: try #require(sync["events"]))
    let draft = try #require(JSONDecoder().decode([SyncReviewEvent].self, from: data).first)
    let pending = try await reviews.enqueue(draft, in: owner)

    let content = ContentPackStore(file: storeFile)
    #expect(try await content.active() == nil)
    let first = try await content.install(release(version: 3, generation: 1))
    let queries = ["かくうねこ", "カクウネコ", "Kakuu neko", "架空猫", "mèo tưởng tượng", "meo tuong tuong"]
    for query in queries {
        #expect(first.search(query).map(\.id) == ["p04-fixture-vocab"])
    }
    #expect(!first.entries.contains { $0.id == "p04-fixture-private" })

    await #expect(throws: ContentPackError.invalidPack) {
        try await content.install(release(version: 4, generation: 2, wrongDigest: true))
    }
    #expect(try await content.active()?.version == 3)
    let second = try await content.install(release(version: 4, generation: 2, altered: true))
    #expect(second.entries.first?.senses.first?.meaning == "Mèo trong tưởng tượng")

    let reopened = ContentPackStore(file: storeFile)
    #expect(try await reopened.active()?.version == 4)
    #expect(try await reopened.rollback()?.version == 3)
    #expect(try await reopened.install(release(version: 4, generation: 2, altered: true)).version == 3)

    let restored = try await reopened.install(release(version: 3, generation: 3))
    #expect(restored.entries.first?.senses.first?.meaning == "Mèo tưởng tượng")
    let exported = try #require(await reopened.exportActive())
    let imported = ContentPackStore(file: directory.appendingPathComponent("round-trip.json"))
    let roundTrip = try await imported.install(exported)
    #expect(roundTrip.version == restored.version)
    #expect(roundTrip.entries.map(\.id) == restored.entries.map(\.id))
    #expect(!String(decoding: exported, as: UTF8.self).contains(pending.eventId))
    #expect(try await reviews.read(owner).pending.map(\.event) == [pending])
}
