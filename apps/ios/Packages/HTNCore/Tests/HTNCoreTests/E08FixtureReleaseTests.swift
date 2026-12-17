import CryptoKit
import Foundation
import Testing
@testable import HTNCore

private typealias Object = [String: Any]

private func json(_ object: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
}

private func hash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

// Snapshot of makeWorkerFixtureRelease(2). Expand the repeated entry instead of storing 200 copies.
private struct Sample {
    let invalidBindings: [[Object]]
    var manifest: Object
    var bodies: [String]
    var wav: Data
    var sets: [Object]

    init() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let data = try Data(contentsOf: root.appendingPathComponent("Fixtures/E08-v2.json"))
        let snapshot = try #require(JSONSerialization.jsonObject(with: data) as? Object)
        invalidBindings = try #require(snapshot["invalidBindings"] as? [[Object]])
        let template = try #require(snapshot["template"] as? String)
        let tone = try #require(snapshot["tone"] as? String)
        wav = try #require(Data(base64Encoded: tone))
        let entries = (["a"] + (0..<199).map(String.init)).map {
            template.replacingOccurrences(of: "p14-synthetic-b", with: "p14-synthetic-" + $0)
        }
        bodies = [entries.joined(separator: ","), template].map {
            #"{"schemaVersion":1,"version":2,"entries":["# + $0 + "]}"
        }
        let raw = try #require(snapshot["manifest"] as? Object)
        manifest = raw
        // RPC returns sets separately, with source in place of entryId.
        let entry = try #require(JSONSerialization.jsonObject(with: Data(template.utf8)) as? Object)
        var forms = try #require(raw["sets"] as? [Object])
        let items = try #require(forms[0]["items"] as? [Object])
        forms[0]["items"] = items.map { item in
            var projected = item
            projected.removeValue(forKey: "entryId")
            projected["source"] = entry["source"]
            return projected
        }
        sets = forms
    }

    func read(header: (inout Object) -> Void = { _ in }) throws -> E08FixtureRelease {
        try snapshot(header: header).verified()
    }

    func snapshot(header: (inout Object) -> Void = { _ in }) throws -> E08FixtureStore.Snapshot {
        let payload = try json(manifest)
        var response: Object = ["version": 2, "generation": 7, "packCount": 2, "manifest": manifest,
                                "manifestPayload": String(decoding: payload, as: UTF8.self),
                                "sha256": hash(payload), "sets": sets, "invalidated": [String]()]
        header(&response)
        var packs: [String: Data] = [:]
        for (index, body) in bodies.enumerated() {
            let bytes = Data(body.utf8)
            packs["pack-\(index + 1)"] = try json(["body": body, "bytes": bytes.count, "sha256": hash(bytes)])
        }
        return try E08FixtureStore.Snapshot(response: json(response), packResponses: packs, audio: ["test-tone": wav])
    }

    // Control derived from the v2 sample: advance both pack versions and both copies of the set revision.
    mutating func advance() throws {
        manifest["version"] = 3
        let pack = try #require(JSONSerialization.jsonObject(with: Data(bodies[1].utf8)) as? Object)
        let entry = try #require((pack["entries"] as? [Object])?.first)
        let sense = try #require((entry["senses"] as? [Object])?.first)
        let unit = try #require(sense["unitId"] as? String)
        manifest["bindings"] = [["version": 3, "key": "3/p14-fixture-e08/r3/listening",
                                 "shortID": "e08-10000000-0000-4000-8000-000000000003",
                                 "unit": unit, "mode": "recognition"]] as [Object]
        var forms = try #require(manifest["sets"] as? [Object])
        forms[0]["revision"] = "r3"
        manifest["sets"] = forms
        sets[0]["revision"] = "r3"
        var refs = try #require(manifest["packs"] as? [Object])
        for index in bodies.indices {
            bodies[index] = bodies[index].replacingOccurrences(of: #""version":2"#, with: #""version":3"#)
            refs[index]["sha256"] = hash(Data(bodies[index].utf8))
        }
        manifest["packs"] = refs
    }
}

struct E08FixtureReleaseTests {
    @Test func fourSkillFixtureOnlyBindsTheListeningSection() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("catalog")
        let store = ContentPackStore(file: file)
        let snapshot = try Sample().snapshot()
        let release = try snapshot.verified()
        let form = try #require(release.sets.first)
        try #require(form.items.map(\.skill) == ["recall", "grammar", "reading", "listening"])
        let keys = form.items.map { "\(release.version)/\(form.id)/\(form.revision)/\($0.id)" }
        #expect(release.bindings.map(\.key) == [keys[3]])
        try await store.installE08(snapshot)
        let section = try await store.listeningExamFixture(setID: form.id, level: form.level)
        #expect(section.map(\.id) == release.bindings.map(\.shortID))
        #expect(section.compactMap(\.recording?.key) == [keys[3]])
        #expect(section.first?.question.audio == nil)
        #expect(section.first?.recording?.transcript == form.items[3].audio)

        // A stale same-name track in active storage must not be played or silently repaired.
        var stale = snapshot.audio
        let track = try #require(form.items[3].trackId)
        stale[track]?[100] ^= 1
        let damaged = E08FixtureStore.Snapshot(response: snapshot.response,
            packResponses: snapshot.packResponses, audio: stale)
        try PropertyListEncoder().encode(damaged).write(to: file.appendingPathExtension("e08"))
        let reopened = ContentPackStore(file: file)
        await #expect(throws: ContentPackError.invalidPack) {
            try await reopened.listeningExamFixture(setID: form.id, level: form.level)
        }
    }

    @Test func listeningSectionPinsItsOwnRevisionAndBytes() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = ContentPackStore(file: dir.appendingPathComponent("catalog"))
        let setID = "p14-fixture-e08"
        var sample = try Sample()
        try await store.installE08(sample.snapshot())
        let old = try await store.listeningExamFixture(setID: setID, level: "N5")
        #expect(old.count == 1)
        let r2 = try #require(old.first)
        let original = sample.wav
        try sample.advance()
        sample.wav[sample.wav.count - 1] ^= 1
        var tracks = try #require(sample.manifest["tracks"] as? [Object])
        tracks[0]["sha256"] = hash(sample.wav)
        sample.manifest["tracks"] = tracks
        try await store.installE08(sample.snapshot { $0["version"] = 3; $0["generation"] = 8 })
        let current = try await store.listeningExamFixture(setID: setID, level: "N5")
        let r3 = try #require(current.first)
        #expect(r2.recording?.key == "2/p14-fixture-e08/r2/listening")
        #expect(r3.recording?.key == "3/p14-fixture-e08/r3/listening")
        #expect(r2.id != r3.id)
        #expect(r2.recording?.trackID == r3.recording?.trackID)
        #expect(r2.recording?.wav == original)
        #expect(r3.recording?.wav == sample.wav)
        #expect(r3.question.audio == nil)
        await #expect(throws: ContentPackError.invalidPack) {
            try await store.listeningExamFixture(setID: "other", level: "N5")
        }
        await #expect(throws: ContentPackError.invalidPack) {
            try await store.listeningExamFixture(setID: setID, level: "N4")
        }
        try await store.installE08(sample.snapshot {
            $0["version"] = 3
            $0["generation"] = 9
            $0["invalidated"] = ["3/p14-fixture-e08/r3/listening"]
        })
        await #expect(throws: ContentPackError.invalidPack) {
            try await store.listeningExamFixture(setID: setID, level: "N5")
        }
    }

    @Test func reopensPendingGuestReviewForV2Fixture() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("e08-\(UUID())")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("active.plist")
        let db = dir.appendingPathComponent("guest.sqlite")

        // Test-only, lossless for this short fixture. SyncReviewEvent disallows slash-separated IDs.
        func identity(_ release: E08FixtureRelease) throws -> String {
            let form = try #require(release.sets.first)
            let item = try #require(form.items.first { $0.skill == "listening" })
            #expect(item.trackId == "test-tone")
            return "\(release.version)/\(form.id)/\(form.revision)/\(item.id)"
        }
        func alias(_ key: String) -> String {
            key.utf8.map { String(format: "%02x", $0) }.joined()
        }

        let saved: SyncReviewEvent
        let session: SyncSession
        let device: String
        do {
            let store = E08FixtureStore(file: file)
            let sample = try Sample()
            try store.install(sample.snapshot())
            let release = try store.active().release
            let key = try identity(release)
            #expect(key == "2/p14-fixture-e08/r2/listening")
            // The public projection omits entryId. Check the fixture binding before choosing a unit.
            let form = try #require(release.sets.first)
            let item = try #require(form.items.first { $0.id == "listening" })
            #expect(release.packs.map { $0.entries.count } == [200, 1])
            let entry = try #require(release.packs[1].entries.first)
            let forms = try #require(sample.manifest["sets"] as? [Object])
            let items = try #require(forms[0]["items"] as? [Object])
            let raw = try #require(items.first { $0["id"] as? String == item.id })
            #expect(raw["entryId"] as? String == entry.id)
            let unit = try #require(entry.senses.first?.unitId)
            let database = try SQLiteSyncStore(url: db)
            session = try await database.activateGuest()
            device = try await database.read(session).deviceId
            let eventID = UUID().uuidString.lowercased()
            func draft(_ revision: String) -> SyncReviewEvent {
                SyncReviewEvent(eventId: eventID, memoryUnitId: unit, occurredAt: "2026-12-16T00:00:00Z",
                                schedulerConfigId: MemoryEngine.defaultConfigId, contentVersion: release.version,
                                outcome: item.correct == 0 ? .correctIndependent : .incorrect,
                                mode: .recognition, questionRevisionId: revision)
            }
            await #expect(throws: SyncStoreError.invalidEvent) {
                try await database.enqueue(draft(key), in: session, usingCurrentScheduler: true)
            }
            #expect(try await database.read(session).pending.isEmpty)
            saved = try await database.enqueue(draft(alias(key)), in: session, usingCurrentScheduler: true)
        }

        let reopened = try E08FixtureStore(file: file).active().release
        let database = try SQLiteSyncStore(url: db)
        let resumed = try await database.resumeLocal()
        #expect(resumed == session)
        let state = try await database.read(resumed)
        #expect(state.deviceId == device)
        #expect(state.pending.map(\.event) == [saved])
        let pending = try #require(state.pending.first)
        #expect(pending.rejection == nil)
        #expect(pending.event.deviceSequence == 1)
        #expect(pending.event.contentVersion == 2)
        let reopenedKey = try identity(reopened)
        #expect(pending.event.questionRevisionId == alias(reopenedKey))
        #expect(pending.event.memoryUnitId == "p14-synthetic-b-unit")
        #expect(pending.event.outcome == .correctIndependent)
    }

    @Test func reopensExactActiveAfterRejectedUpdate() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("e08-\(UUID())")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("active.plist")
        var sample = try Sample()
        let original = try sample.snapshot()
        try E08FixtureStore(file: file).install(original)
        let saved = try Data(contentsOf: file)

        func checkDisk() throws {
            let active = try E08FixtureStore(file: file).active()
            #expect(active.snapshot == original)
            #expect(active.release.version == 2 && active.release.generation == 7)
            #expect(active.release.packs.map(\.version) == [2, 2])
            #expect(active.release.packs.map { $0.entries.count } == [200, 1])
            let form = try #require(active.release.sets.first)
            #expect(form.id == "p14-fixture-e08" && form.revision == "r2")
            let id = try #require(form.items.last?.trackId)
            let bytes = try #require(active.snapshot.audio[id])
            #expect(id == "test-tone" && bytes.count == 4044)
            #expect(hash(bytes) == active.release.tracks.first?.sha256)
        }
        try checkDisk()

        try sample.advance()
        func next() throws -> E08FixtureStore.Snapshot {
            try sample.snapshot { $0["version"] = 3; $0["generation"] = 8 }
        }
        let control = try next().verified()
        #expect(control.version == 3 && control.generation == 8 && control.sets.first?.revision == "r3")
        sample.wav[100] ^= 1
        let badAudio = try next()
        sample.wav[100] ^= 1
        sample.bodies[1] += " "
        let badPack = try next()
        for invalid in [badAudio, badPack] {
            #expect(throws: ContentPackError.invalidPack) { try E08FixtureStore(file: file).install(invalid) }
            #expect(try Data(contentsOf: file) == saved)
            try checkDisk()
        }

        // A decodable file alone must not be treated as a verified active release.
        try PropertyListEncoder().encode(badAudio).write(to: file, options: .atomic)
        #expect(throws: ContentPackError.invalidPack) { try E08FixtureStore(file: file).active() }
    }

    @Test func v1EnvelopeStillUsesSchemaOne() throws {
        let body = try Sample().bodies[1]
        let bytes = Data(body.utf8)
        var envelope: Object = ["schemaVersion": 1, "version": 2, "generation": 7, "bytes": bytes.count,
                                "payload": body, "sha256": hash(bytes)]
        func read() throws -> KnowledgePack {
            try JSONDecoder().decode(PackEnvelope.self, from: json(envelope)).verified()
        }
        #expect(try read().entries.first?.id == "p14-synthetic-b")
        envelope["schemaVersion"] = 2
        #expect(throws: ContentPackError.invalidPack) { try read() }
    }

    @Test func readsTwoPacksAndProjectedSet() throws {
        let release = try Sample().read()
        #expect(release.version == 2 && release.generation == 7)
        #expect(release.packs.map(\.schemaVersion) == [1, 1])
        #expect(release.packs.map { $0.entries.count } == [200, 1])
        let form = try #require(release.sets.first)
        #expect(form.id == "p14-fixture-e08" && form.revision == "r2")
        #expect(form.items.map(\.correct) == [0, 1, 2, 0])
        #expect(form.items.last?.trackId == "test-tone")
        #expect(release.tracks.first?.bytes == 4044)
    }

    @Test func checksExactPayloadAndMetadata() throws {
        let sample = try Sample()
        #expect(throws: ContentPackError.invalidPack) {
            try sample.read { $0["manifestPayload"] = ($0["manifestPayload"] as? String ?? "") + " " }
        }
        for (field, value) in [("version", 3), ("generation", 0), ("packCount", 1)] {
            #expect(throws: ContentPackError.invalidPack) { try sample.read { $0[field] = value } }
        }
        var other = sample.manifest
        other["fixture"] = false
        #expect(throws: ContentPackError.invalidPack) { try sample.read { $0["manifest"] = other } }
        var changed = sample
        changed.manifest = other
        #expect(throws: ContentPackError.invalidPack) { try changed.read() }
        changed.manifest = sample.manifest
        changed.manifest["schemaVersion"] = 1
        #expect(throws: ContentPackError.invalidPack) { try changed.read() }
    }

    @Test func rejectsWrongBlobAndInnerSchemaEvenAfterRehash() throws {
        var sample = try Sample()
        sample.wav[100] ^= 1
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        sample.wav[100] ^= 1
        sample.bodies[1] = sample.bodies[1].replacingOccurrences(of: #""schemaVersion":1"#, with: #""schemaVersion":2"#)
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        var refs = try #require(sample.manifest["packs"] as? [Object])
        refs[1]["sha256"] = hash(Data(sample.bodies[1].utf8))
        sample.manifest["packs"] = refs
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
    }

    @Test func verifiesReferencesAcrossPacks() throws {
        let original = try Sample()
        var sample = original
        var refs = try #require(sample.manifest["packs"] as? [Object])
        refs[1]["bytes"] = sample.bodies[1].utf8.count - 1
        sample.manifest["packs"] = refs
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        // Both packs individually valid, with distinct pack IDs, but repeated entry/sense/unit IDs.
        sample.bodies[1] = sample.bodies[0]
        refs[1] = refs[0]
        refs[1]["id"] = "pack-2"
        sample.manifest["packs"] = refs
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        let revision = "1/p14-fixture-e08/r1/recall"
        let release = try original.read { $0["invalidated"] = [revision] }
        #expect(release.invalidated == [revision])
        #expect(throws: ContentPackError.invalidPack) { try original.read { $0["invalidated"] = ["r1"] } }
    }

    @Test func rejectsUnboundAnswerOrTrack() throws {
        var sample = try Sample()
        var items = try #require(sample.sets[0]["items"] as? [Object])
        items[0]["correct"] = 1
        sample.sets[0]["items"] = items
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        sample = try Sample()
        var forms = try #require(sample.manifest["sets"] as? [Object])
        var draft = try #require(forms[0]["items"] as? [Object])
        draft[3]["trackId"] = "unknown"
        forms[0]["items"] = draft
        sample.manifest["sets"] = forms
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        sample = try Sample()
        var tracks = try #require(sample.manifest["tracks"] as? [Object])
        tracks[0]["license"] = "UNKNOWN"
        sample.manifest["tracks"] = tracks
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        tracks[0]["license"] = "FIXTURE"
        tracks[0]["bytes"] = sample.wav.count - 1
        sample.manifest["tracks"] = tracks
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
        tracks[0]["bytes"] = sample.wav.count
        tracks[0]["id"] = "missing"
        sample.manifest["tracks"] = tracks
        #expect(throws: ContentPackError.invalidPack) { try sample.read() }
    }
}

// In-memory proposal only. IDs belong to published fixture rows, never to attempts.
private struct FixtureIdentityMap {
    struct Row {
        let id: UUID
        let version: Int
        let key: String
        let item: E08FixtureRelease.Item
        var shortID: String { "e08-" + id.uuidString.lowercased() }

        init(_ release: E08FixtureRelease, id: UUID) throws {
            let form = try #require(release.sets.first)
            item = try #require(form.items.first { $0.id == "listening" })
            version = release.version
            key = "\(version)/\(form.id)/\(form.revision)/\(item.id)"
            self.id = id
        }
    }

    struct Pending: Codable, Equatable {
        let version: Int
        let key, shortID: String
        let selected: Int
    }

    let rows: [Row]

    init?(_ rows: [Row]) {
        guard Set(rows.map(\.key)).count == rows.count,
              Set(rows.map(\.id)).count == rows.count else { return nil }
        self.rows = rows
    }

    func shortID(for key: String) -> String? {
        rows.first { $0.key == key }?.shortID
    }

    func row(for shortID: String) -> Row? {
        rows.first { $0.shortID == shortID }
    }

    func resolve(_ pending: Pending) -> Row? {
        guard let row = row(for: pending.shortID),
              row.version == pending.version, row.key == pending.key,
              row.item.options.indices.contains(pending.selected) else { return nil }
        return row
    }
}

private extension Sample {
    mutating func reverseListeningOptions() throws {
        var forms = try #require(manifest["sets"] as? [Object])
        for projected in [false, true] {
            var items = try #require((projected ? sets : forms)[0]["items"] as? [Object])
            let index = try #require(items.firstIndex { $0["id"] as? String == "listening" })
            let options = try #require(items[index]["options"] as? [String])
            let correct = try #require(items[index]["correct"] as? Int)
            items[index]["options"] = Array(options.reversed())
            items[index]["correct"] = options.count - 1 - correct
            if projected { sets[0]["items"] = items } else { forms[0]["items"] = items }
        }
        manifest["sets"] = forms
    }
}

struct E08IdentityTests {
    private typealias Map = FixtureIdentityMap

    private func versions() throws -> (Map.Row, Map.Row) {
        var sample = try Sample()
        let v2 = try sample.read()
        try sample.advance()
        try sample.reverseListeningOptions()
        let v3 = try sample.read { $0["version"] = 3 }
        #expect(v2.packs.count == 2 && v3.packs.count == 2)
        return (try Map.Row(v2, id: #require(UUID(uuidString: "10000000-0000-4000-8000-000000000002"))),
                try Map.Row(v3, id: #require(UUID(uuidString: "10000000-0000-4000-8000-000000000003"))))
    }

    @Test func roundTripUsesOriginalOptionOrder() throws {
        let (a, b) = try versions()
        let map = try #require(Map([b, a]))
        #expect(a.key == "2/p14-fixture-e08/r2/listening")
        #expect(b.key == "3/p14-fixture-e08/r3/listening")
        #expect(a.shortID != b.shortID)
        for (row, index) in [(a, 0), (b, 2)] {
            let id = try #require(map.shortID(for: row.key))
            #expect(map.row(for: id)?.key == row.key)
            #expect(id == row.shortID)
            let attempt = Map.Pending(version: row.version, key: row.key, shortID: id, selected: index)
            let resolved = try #require(map.resolve(attempt))
            #expect(resolved.key == row.key)
            #expect(resolved.item.options[index] == "A")
            #expect(resolved.item.correct == index)
        }
        #expect(b.item.options[0] == "C")
    }

    @Test func missingVersionDefersPendingWithoutRebinding() throws {
        let (a, b) = try versions()
        let old = Map.Pending(version: 2, key: a.key, shortID: a.shortID, selected: 0)
        let bytes = try JSONEncoder().encode(old)
        let pending = try JSONDecoder().decode(Map.Pending.self, from: bytes)
        let currentOnly = try #require(Map([b]))
        #expect(currentOnly.shortID(for: a.key) == nil)
        #expect(currentOnly.row(for: pending.shortID) == nil)
        #expect(currentOnly.resolve(pending) == nil)
        #expect(pending == old)
        let restored = try #require(Map([a, b]))
        #expect(restored.resolve(pending)?.key == a.key)
        #expect(restored.resolve(pending)?.item.correct == pending.selected)
        #expect(restored.resolve(.init(version: 2, key: a.key, shortID: a.shortID, selected: 3)) == nil)
        #expect(restored.resolve(.init(version: 3, key: a.key, shortID: a.shortID, selected: 0)) == nil)
        #expect(restored.resolve(.init(version: 2, key: a.key, shortID: b.shortID, selected: 0)) == nil)
        #expect(restored.resolve(.init(version: 2, key: b.key, shortID: a.shortID, selected: 0)) == nil)
    }

    @Test func reopensVersionedMapsAndPendingWithoutReseeding() throws {
        let files = FileManager.default
        let dir = files.temporaryDirectory.appendingPathComponent("e08-map-\(UUID())")
        try files.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: dir) }
        let queue = dir.appendingPathComponent("pending.json")
        func mapping(_ version: Int) -> URL { dir.appendingPathComponent("map-\(version).json") }
        func store(_ version: Int) -> E08FixtureStore {
            E08FixtureStore(file: dir.appendingPathComponent("v\(version).plist"))
        }

        do {
            var sample = try Sample()
            for version in [2, 3] {
                if version == 3 {
                    try sample.advance()
                    try sample.reverseListeningOptions()
                }
                let snapshot = try sample.snapshot { $0["version"] = version }
                try store(version).install(snapshot)
                let row = try Map.Row(snapshot.verified(), id: UUID())
                try JSONEncoder().encode([row.key: row.id]).write(to: mapping(version), options: .atomic)
                if version == 2 {
                    let old = Map.Pending(version: 2, key: row.key, shortID: row.shortID, selected: 0)
                    try JSONEncoder().encode(old).write(to: queue, options: .atomic)
                }
            }
        }

        func reopen() throws -> Map {
            var rows: [Map.Row] = []
            for version in [3, 2] where files.fileExists(atPath: mapping(version).path) {
                let bytes = try Data(contentsOf: mapping(version))
                let ids = try JSONDecoder().decode([String: UUID].self, from: bytes)
                let binding = try #require(ids.first)
                let row = try Map.Row(store(version).active().release, id: binding.value)
                try #require(row.version == version && row.key == binding.key)
                rows.append(row)
            }
            return try #require(Map(rows))
        }

        let bytes = try Data(contentsOf: queue)
        let pending = try JSONDecoder().decode(Map.Pending.self, from: bytes)
        let map = try reopen()
        let old = try #require(map.resolve(pending))
        #expect(old.key == "2/p14-fixture-e08/r2/listening")
        #expect(map.shortID(for: old.key) == pending.shortID)
        #expect(map.row(for: pending.shortID)?.key == old.key)
        #expect(pending.selected == 0 && old.item.correct == pending.selected)
        #expect(old.item.options[pending.selected] == "A")
        let newID = try #require(map.shortID(for: "3/p14-fixture-e08/r3/listening"))
        let new = try #require(map.row(for: newID))
        #expect(newID != pending.shortID)
        #expect(new.item.correct == 2 && new.item.options[2] == "A")
        #expect(new.item.options[pending.selected] == "C")

        try files.removeItem(at: mapping(2))
        let incomplete = try reopen()
        #expect(incomplete.row(for: newID)?.key == new.key)
        #expect(incomplete.resolve(pending) == nil)
        #expect(try Data(contentsOf: queue) == bytes)
    }

    #if DEBUG
    @Test func pendingKeepsOriginalUnitAfterActiveVersionChanges() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let db = dir.appendingPathComponent("owner.sqlite")
        let catalog = dir.appendingPathComponent("catalog")
        let file = catalog.appendingPathExtension("e08")
        var sample = try Sample()
        let r2 = try sample.snapshot()
        let original: SyncReviewEvent
        let session: SyncSession
        let owner = UUID(uuidString: "90000000-0000-4000-8000-000000000001")!
        do {
            let packs = ContentPackStore(file: catalog)
            try await packs.installE08(r2)
            let link = try #require(E08FixtureStore(file: file).active().release.bindings.first)
            let store = try SQLiteSyncStore(url: db, fixtureCatalog: catalog)
            session = try await store.activate(ownerId: owner.uuidString)
            let draft = SyncReviewEvent(eventId: UUID().uuidString.lowercased(), memoryUnitId: link.unit,
                                        occurredAt: "2026-12-16T00:00:00Z", schedulerConfigId: MemoryEngine.defaultConfigId,
                                        contentVersion: link.version, outcome: .correctIndependent,
                                        mode: link.mode, questionRevisionId: link.shortID)
            original = try await store.enqueue(draft, in: session)
            sample.bodies[1] = sample.bodies[1].replacingOccurrences(of: "p14-synthetic-b-unit", with: "p14-synthetic-b-r3-u")
            try sample.advance()
            try sample.reverseListeningOptions()
            try await packs.installE08(sample.snapshot { $0["version"] = 3; $0["generation"] = 8 })
        }

        let archive = E08FixtureStore(file: file)
        let active = try archive.active()
        let current = try #require(active.release.bindings.first)
        #expect(current.version == 3 && current.unit != original.memoryUnitId)
        #expect(current.shortID != original.questionRevisionId)
        #expect(original.deviceSequence == 1 && original.contentVersion == 2)
        #expect(original.memoryUnitId == "p14-synthetic-b-unit" && original.mode == .recognition)
        #expect(original.questionRevisionId == "e08-10000000-0000-4000-8000-000000000002")
        #expect(try archive.binding(for: original)?.key == "2/p14-fixture-e08/r2/listening")
        let reopened = try SQLiteSyncStore(url: db, fixtureCatalog: catalog)
        #expect(try await reopened.resumeLocal() == session)
        #expect(try await reopened.batch(session)?.events == [original])

        try FileManager.default.removeItem(at: archive.archiveURL(2))
        #expect(try archive.binding(for: original) == nil)
        await #expect(throws: ContentPackError.noPack) { try await reopened.batch(session) }
        let again = try SQLiteSyncStore(url: db, fixtureCatalog: catalog)
        let pending = try await again.read(session).pending
        #expect(pending.map(\.event) == [original] && pending.first?.rejection == nil)
        let bytes = try Data(contentsOf: file)
        let packs = ContentPackStore(file: catalog)
        let url = try #require(URL(string: "http://127.0.0.1"))
        func restore(_ source: E08FixtureStore.Snapshot?) async throws {
            let client = ContentPackClient(origin: url) { path in
                let base = "api/v1/content-v2/2"
                guard let source else { throw ContentPackError.downloadFailed }
                if path == base { return source.response }
                for (id, data) in source.packResponses where path == "\(base)/pack/\(id)" { return data }
                for (id, data) in source.audio where path == "\(base)/audio/\(id)" { return data }
                throw ContentPackError.downloadFailed
            }
            try await client.restoreLoopbackFixture(for: original, in: packs)
        }
        var changed = try Sample()
        try changed.reverseListeningOptions()
        let rehashed = try changed.snapshot()
        #expect(try rehashed.verified().version == 2)
        let corrupt = try Sample().snapshot { $0["sha256"] = String(repeating: "0", count: 64) }
        for source in [nil, active.snapshot, corrupt, rehashed] {
            let error = source == nil ? ContentPackError.downloadFailed : .invalidPack
            await #expect(throws: error) { try await restore(source) }
            #expect(!FileManager.default.fileExists(atPath: archive.archiveURL(2).path))
            #expect(try Data(contentsOf: file) == bytes)
            #expect(try await again.read(session).pending == pending)
            await #expect(throws: ContentPackError.noPack) { try await again.batch(session) }
        }
        try await restore(r2)
        #expect(try Data(contentsOf: file) == bytes)
        #expect(try await again.read(session).pending == pending)
        let batch = try #require(try await again.batch(session))
        #expect(batch.events == [original])
        #expect(try archive.active().snapshot == active.snapshot)
        #if os(macOS)
        // Only set by scripts/p14_k2/restore.py, with an ephemeral synthetic owner.
        if let raw = ProcessInfo.processInfo.environment["HTN_K2_LOOPBACK"] {
            struct Config: Decodable { let port: UInt16; let session: OwnerSession }
            let config = try JSONDecoder().decode(Config.self, from: Data(raw.utf8))
            try #require(config.session.ownerId == owner)
            let url = try #require(URL(string: "http://127.0.0.1:\(config.port)"))
            let transport = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
            defer { transport.finishTasksAndInvalidate() }
            let client = OwnerClient(origin: url) { request in
                let (data, response) = try await transport.data(for: request)
                if request.url?.path == "/api/v1/sync/push" {
                    let ack = try JSONDecoder().decode(SyncAck.self, from: data)
                    try #require(ack.accepted == [original.eventId] && ack.duplicates.isEmpty && ack.rejected.isEmpty)
                }
                return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
            }
            try await client.synchronize(store: again, in: session, using: config.session)
            let result = try await again.read(session)
            #expect(result.pending.isEmpty)
            #expect(result.journal.compactMap(\.change.event) == [original])
            print("K2 confirmed \(original.eventId)")
        }
        #endif
    }
    #endif

    @Test func rejectsDuplicateKeyOrReusedID() throws {
        let (a, b) = try versions()
        let v2 = try Sample().read()
        let sameKey = try Map.Row(v2, id: b.id)
        #expect(Map([a, sameKey]) == nil)
        #expect(Map([b, sameKey]) == nil)
    }
}

#if DEBUG
extension E08IdentityTests {
    @Test func checksK2BindingBeforeFixtureActivation() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("catalog")
        let active = file.appendingPathExtension("e08")
        let store = ContentPackStore(file: file)
        let db = dir.appendingPathComponent("pending.sqlite")
        let reviews = try SQLiteSyncStore(url: db)
        let guest = try await reviews.activateGuest()
        var fixture = try Sample()
        #expect(try hash(json(fixture.manifest)) == "facc5119de5e789db09555965260e71ac5824f679a63b7e50d4a9569637d7637")
        let good = try fixture.snapshot()
        try await store.installE08(good)
        let saved = try Data(contentsOf: active)
        let release = try E08FixtureStore(file: active).active().release
        let link = try #require(release.bindings.first)
        #expect(link.key == "2/p14-fixture-e08/r2/listening")
        let draft = SyncReviewEvent(eventId: UUID().uuidString.lowercased(), memoryUnitId: link.unit,
                                    occurredAt: "2026-12-16T00:00:00Z", schedulerConfigId: MemoryEngine.defaultConfigId,
                                    contentVersion: link.version, outcome: .correctIndependent,
                                    mode: link.mode, questionRevisionId: link.shortID)
        let pending = try await reviews.enqueue(draft, in: guest)
        let row = try #require((fixture.manifest["bindings"] as? [Object])?.first)
        #expect(fixture.invalidBindings.count == 8)
        for changes in fixture.invalidBindings.map(Optional.some) + [nil] {
            fixture.manifest["bindings"] = changes?.map { patch -> Object in
                var changed = row
                for (key, value) in patch { changed[key] = value is NSNull ? nil : value }
                return changed
            }
            let candidate = try fixture.snapshot()
            do {
                try await store.installE08(candidate)
                Issue.record("Unexpected activation of malformed binding")
            } catch ContentPackError.invalidPack {
                // Invalid mapping after successful decode.
            } catch DecodingError.keyNotFound(let key, _) {
                #expect(key.stringValue == "mode")
            }
            #expect(try Data(contentsOf: active) == saved)
            #expect(try E08FixtureStore(file: active).active().snapshot == good)
            #expect(try await SQLiteSyncStore(url: db).read(guest).pending.map(\.event) == [pending])
        }
    }
}
#endif

struct MockOptionsTests {
    private func vectors() throws -> Object {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try #require(JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("Fixtures/MockOptions.json"))) as? Object)
    }

    // Non-listening vectors have no track or listening binding. Reuse the real fixture pack bytes.
    private func snapshot(_ vector: Object, override: Object = [:]) throws -> E08FixtureStore.Snapshot {
        var sample = try Sample()
        let version = try #require(vector["version"] as? Int)
        var refs = try #require(sample.manifest["packs"] as? [Object])
        for i in sample.bodies.indices {
            sample.bodies[i] = sample.bodies[i].replacingOccurrences(of: #""version":2"#, with: "\"version\":\(version)")
            refs[i]["sha256"] = hash(Data(sample.bodies[i].utf8))
        }
        let source = try #require((sample.sets[0]["items"] as? [Object])?.first?["source"])
        var items = try #require(vector["items"] as? [Object])
        for i in items.indices {
            let options = try #require(items[i]["options"] as? [String])
            let correct = try #require(items[i]["correct"] as? Int)
            let answer = items[i].removeValue(forKey: "answer") as? String
            #expect(options[correct] == answer)
            items[i]["entryId"] = "p14-synthetic-b"
            items[i]["explanation"] = "fixture"
        }
        items[0].merge(override) { _, new in new }
        var form: Object = ["id": vector["setId"]!, "revision": vector["setRevision"]!, "level": "N5", "items": items]
        var manifest = sample.manifest
        manifest["packs"] = refs
        manifest["version"] = version
        manifest["tracks"] = [Object]()
        manifest["bindings"] = [Object]()
        manifest["sets"] = [form]
        form["items"] = items.map { item in
            var projected = item
            projected.removeValue(forKey: "entryId")
            projected["source"] = source
            return projected
        }
        let payload = try json(manifest)
        let header: Object = ["version": version, "generation": version, "packCount": 2, "manifest": manifest,
                              "manifestPayload": String(decoding: payload, as: UTF8.self), "sha256": hash(payload),
                              "sets": [form], "invalidated": [String]()]
        return try .init(response: json(header), packResponses: sample.snapshot().packResponses, audio: [:])
    }

    @Test func replayOptionsByExactRevision() throws {
        let data = try vectors()
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("fixture")
        for vector in try #require(data["snapshots"] as? [Object]) {
            let input = try snapshot(vector)
            let form = try input.verified().sets[0]
            #expect(form.items.map { $0.options.count } == [4, 3, 2])
            #expect(form.items.map { $0.options[$0.correct] } == ["D", "C", "B"])
            try E08FixtureStore(file: file).install(input)
        }
        let reopened = E08FixtureStore(file: file)
        #expect(try reopened.active().release.version == 8)
        for name in ["reopen", "reject"] {
            for row in try #require(data[name] as? [Object]) {
                let key = try #require(row["key"] as? String)
                let version = try #require(Int(key.prefix(1)))
                let selected = row["selected"] as? Int
                if name == "reject" {
                    #expect(throws: ContentPackError.self) {
                        try reopened.archivedChoice(version: version, key: key, selected: selected)
                    }
                } else {
                    let actual = try reopened.archivedChoice(version: version, key: key, selected: selected)
                    #expect(actual == row["expect"] as? String)
                }
            }
        }
        try FileManager.default.removeItem(at: reopened.archiveURL(7))
        #expect(throws: (any Error).self) {
            try reopened.archivedChoice(version: 7, key: "7/demo/r2/four", selected: 3)
        }
        #expect(try reopened.active().release.version == 8)
    }

    @Test func invalidOptionCountsAndKeys() throws {
        let vector = try #require((try vectors()["snapshots"] as? [Object])?.first)
        for (options, correct) in [(["A"], 0), (["A","B","C","D","E"], 0), (["A"," Ａ "], 0),
                                   (["A","B"], -1), (["A","B"], 2)] {
            let bad = try snapshot(vector, override: ["options": options, "correct": correct])
            #expect(throws: ContentPackError.self) { try bad.verified() }
        }
    }
}
