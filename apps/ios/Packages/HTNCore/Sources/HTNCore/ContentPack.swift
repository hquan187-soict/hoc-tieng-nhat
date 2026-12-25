import CryptoKit
import Foundation

public struct KnowledgeSense: Codable, Sendable {
    public let id: String
    public let unitId: String
    public let meaningKey: String
    public let meaning: String
}

public struct KnowledgeSource: Codable, Sendable {
    public let url: String
    public let license: String
    public let attribution: String
}

public struct KnowledgeEntry: Codable, Identifiable, Sendable {
    public let id: String
    public let kind: String
    public let visibility: String
    public let text: String
    public let level: String
    public let readings: [String]
    public let romaji: [String]
    public let formation: String
    public let relatedIds: [String]
    public let source: KnowledgeSource
    public let senses: [KnowledgeSense]
    public let questions: [ExerciseQuestion]?
}

public struct KnowledgePack: Decodable, Sendable {
    public let schemaVersion: Int
    public let version: Int
    public let entries: [KnowledgeEntry]
    public var invalidQuestionRevisions: [String]?
    /// In lesson order; nil when the release has no lesson table or a broken one.
    public internal(set) var lessons: [CourseLesson]?
    public internal(set) var extras: CourseExtras?

    public func search(_ input: String) -> [KnowledgeEntry] {
        let keywords = searchKey(input).split(whereSeparator: \.isWhitespace)
        return entries.filter { entry in
            let key = searchKey(([entry.text, entry.formation] + entry.readings + entry.romaji + entry.senses.map(\.meaning))
                .joined(separator: " "))
            return keywords.allSatisfy { key.contains($0) }
        }
    }
}

private func searchKey(_ input: String) -> String {
    let compatible = input.precomposedStringWithCompatibilityMapping.lowercased()
    return compatible.map { character in
        let value = String(character).decomposedStringWithCanonicalMapping
        guard let scalar = value.unicodeScalars.first else { return "" }
        if (97...122).contains(scalar.value) { return String(scalar) }
        if character == "đ" { return "d" }
        return String(character.unicodeScalars.map { part in
            if (0x30A1...0x30F6).contains(part.value), let kana = Unicode.Scalar(part.value - 0x60) {
                return kana
            }
            return part
        }.map(String.init).joined())
    }.joined()
}

struct PackEnvelope: Codable {
    let schemaVersion: Int
    let generation: Int
    let version: Int
    let bytes: Int
    let sha256: String
    let payload: String
    let invalidQuestionRevisions: [String]?
    var course: [CourseLesson]?
    var extras: CourseExtras?

    private func lessons(_ entries: [KnowledgeEntry]) -> [CourseLesson]? {
        guard let course, !course.isEmpty, Set(course.map(\.n)).count == course.count,
              course.allSatisfy({ $0.n > 0 && ["N5", "N4", "N3"].contains($0.level) }) else { return nil }
        let ids = Set(entries.map(\.id))
        return course.map { lesson in
            var lesson = lesson
            lesson.items = lesson.items.filter(ids.contains)
            return lesson
        }.sorted { $0.n < $1.n }
    }

    func verified() throws -> KnowledgePack {
        let data = Data(payload.utf8)
        if schemaVersion == 2 {
            guard generation > 0, version > 0, bytes == data.count, bytes <= 40_000_000,
                  catalogDigest(data) == sha256 else { throw ContentPackError.invalidPack }
            guard let parts = try? JSONDecoder().decode([PackEnvelope].self, from: data),
                  (1...64).contains(parts.count), parts.allSatisfy({
                $0.schemaVersion == 1 && $0.version == version && $0.generation == generation
            }) else { throw ContentPackError.invalidPack }
            let entries = try parts.flatMap { try $0.verified().entries }
            guard Set(entries.map(\.id)).count == entries.count else { throw ContentPackError.invalidPack }
            return KnowledgePack(schemaVersion: 2, version: version, entries: entries,
                                 invalidQuestionRevisions: invalidQuestionRevisions, lessons: lessons(entries), extras: extras)
        }
        guard schemaVersion == 1, generation > 0, version > 0, bytes == data.count,
              (1...524_288).contains(bytes),
              SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == sha256 else {
            throw ContentPackError.invalidPack
        }
        var pack = try JSONDecoder().decode(KnowledgePack.self, from: data)
        let ids = Set(pack.entries.map(\.id))
        guard pack.schemaVersion == schemaVersion, pack.version == version, (1...200).contains(pack.entries.count),
              ids.count == pack.entries.count,
              pack.entries.allSatisfy({ entry in
                  entry.visibility == "public" && (
                      (entry.source.license == "FIXTURE" && entry.source.url.hasPrefix("https://fixtures.example.invalid/")) ||
                      (entry.source.license == "ORIGINAL" && entry.source.url == "content/grammar") ||
                      (entry.source.license == "CC BY-SA 4.0" && [
                        "https://www.edrdg.org/pub/Nihongo/JMdict_e.gz",
                        "https://www.edrdg.org/pub/Nihongo/kanjidic2.xml.gz"
                      ].contains(entry.source.url)))
                      && !entry.source.attribution.isEmpty && !entry.text.isEmpty && !entry.senses.isEmpty
                      && ["N5", "N4", "N3"].contains(entry.level)
                      && ["vocabulary", "kanji", "grammar"].contains(entry.kind)
                      && entry.relatedIds.allSatisfy { ids.contains($0) && $0 != entry.id }
              }) else {
            throw ContentPackError.invalidPack
        }
        pack.invalidQuestionRevisions = invalidQuestionRevisions
        let questionIDs = pack.entries.flatMap { ($0.questions ?? []).map(\.id) }
        guard Set(questionIDs).count == questionIDs.count,
              pack.entries.allSatisfy({ entry in
                  let questions = entry.questions ?? []
                  return questions.count <= 24 && questions.allSatisfy { $0.isValid(for: entry) }
              }),
              (invalidQuestionRevisions ?? []).allSatisfy({ $0.range(of: #"^p06-[1-9][0-9]*-[a-z0-9][a-z0-9-]{0,63}$"#, options: .regularExpression) != nil }) else {
            throw ContentPackError.invalidPack
        }
        return pack
    }
}

public enum ContentPackError: Error, Equatable {
    case invalidPack, noPack, downloadFailed
}

public actor ContentPackStore {
    private struct State: Codable {
        let active: PackEnvelope
        let previous: PackEnvelope?
        let seenGeneration: Int
    }

    private let file: URL

    public init(file: URL) {
        self.file = file
    }

    public func active() throws -> KnowledgePack? {
        try read()?.active.verified()
    }

    #if DEBUG
    // Only the listening section has bindings. Pin its ordered questions and verified
    // bytes together at session start, never search by filename across releases.
    public func listeningExamFixture(setID: String, level: String) throws -> [Exercise] {
        let data = try Data(contentsOf: file.appendingPathExtension("e08"))
        let snapshot = try PropertyListDecoder().decode(E08FixtureStore.Snapshot.self, from: data)
        let refs = try E08FixtureRelease.references(snapshot.response)
        guard refs.tracks.allSatisfy({ snapshot.audio[$0] != nil }) else { throw ContentPackError.noPack }
        let release = try snapshot.verified()
        guard let form = release.sets.first(where: { $0.id == setID && $0.level == level })
        else { throw ContentPackError.invalidPack }
        let items = form.items.filter { $0.skill == "listening" }
        guard !items.isEmpty else { throw ContentPackError.invalidPack }
        return try items.map { item in
            let key = "\(release.version)/\(form.id)/\(form.revision)/\(item.id)"
            guard !release.invalidated.contains(key),
                  let binding = release.bindings.first(where: { $0.key == key && $0.version == release.version }),
                  binding.mode == .recognition, let transcript = item.audio,
                  let id = item.trackId, let track = release.tracks.first(where: { $0.id == id }),
                  let wav = snapshot.audio[id],
                  Set(item.options.map(ExerciseQuestion.answerKey)).count == item.options.count
            else { throw ContentPackError.invalidPack }
            let question = ExerciseQuestion(id: item.id, unitId: binding.unit, kind: .listening,
                prompt: item.prompt, answers: [item.options[item.correct]], explanation: item.explanation,
                hints: [], choices: item.options, tokens: nil, audio: nil, template: nil)
            return Exercise(question: question, version: release.version, prompt: item.prompt,
                recording: .init(key: key, revisionID: binding.shortID, trackID: id, sha256: track.sha256,
                                 credit: track.credit, license: track.license, transcript: transcript, wav: wav))
        }
    }

    // Keep synthetic mock snapshots out of the v1 catalog and its rollback pointer.
    func missingArchive(for event: SyncReviewEvent) -> Bool {
        let archive = E08FixtureStore(file: file.appendingPathExtension("e08"))
        return !FileManager.default.fileExists(atPath: archive.archiveURL(event.contentVersion).path)
    }

    func restoreE08(_ snapshot: E08FixtureStore.Snapshot, for event: SyncReviewEvent) throws {
        try E08FixtureStore(file: file.appendingPathExtension("e08")).restore(snapshot, for: event)
    }

    func installE08(_ snapshot: E08FixtureStore.Snapshot) throws {
        try E08FixtureStore(file: file.appendingPathExtension("e08")).install(snapshot)
    }
    #endif

    public func exportActive() throws -> Data? {
        guard let envelope = try read()?.active else { return nil }
        _ = try envelope.verified()
        return try JSONEncoder().encode(envelope)
    }

    @discardableResult
    public func install(_ data: Data) throws -> KnowledgePack {
        let incoming = try JSONDecoder().decode(PackEnvelope.self, from: data)
        let pack = try incoming.verified()
        let state = try read()
        if let state, incoming.generation <= state.seenGeneration {
            // A catalog is encoded on this device, so two downloads of one release can differ byte for byte.
            let same = incoming.sha256 == state.active.sha256 ||
                (incoming.schemaVersion == 2 && state.active.schemaVersion == 2 && incoming.version == state.active.version)
            // After a rollback, downloading a catalog again brings the current release back.
            if incoming.generation == state.seenGeneration && (same || incoming.schemaVersion == 2) {
                try commit(State(active: incoming, previous: same ? state.previous : state.active, seenGeneration: state.seenGeneration))
                return pack
            }
            return try state.active.verified()
        }
        if let state { _ = try state.active.verified() }
        let previous = incoming.sha256 == state?.active.sha256 ? state?.previous : state?.active
        try commit(State(active: incoming, previous: previous, seenGeneration: incoming.generation))
        return pack
    }

    public func archived(version: Int) throws -> KnowledgePack? {
        let state = try read()
        if let active = state?.active, active.version == version { return try active.verified() }
        if let previous = state?.previous, previous.version == version { return try previous.verified() }
        return nil
    }

    public func rollback() throws -> KnowledgePack? {
        guard let state = try read(), let previous = state.previous else { return nil }
        // The previous envelope pins the exact payload and hash that were active.
        let pack = try previous.verified()
        try commit(State(active: previous, previous: nil, seenGeneration: state.seenGeneration))
        return pack
    }

    private func read() throws -> State? {
        do {
            return try JSONDecoder().decode(State.self, from: Data(contentsOf: file))
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        }
    }

    private func commit(_ state: State) throws {
        // One atomic replacement switches the complete verified pack and rollback pointer together.
        try JSONEncoder().encode(state).write(to: file, options: .atomic)
    }
}

private func catalogDigest(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

private struct CatalogHeader: Decodable {
    let generation: Int
    let manifestPayload: String
    let sha256: String
}

private struct CatalogManifest: Decodable {
    struct Part: Decodable {
        let id: String
        let bytes: Int
        let sha256: String
    }
    /// A broken lesson table must not cost the learner the content.
    struct Course: Decodable {
        let lessons: [CourseLesson]?
        let extras: CourseExtras
        private enum CodingKeys: CodingKey { case lessons, ruby, pictures }
        init(from decoder: Decoder) throws {
            let values = try? decoder.container(keyedBy: CodingKeys.self)
            lessons = try? values?.decode([CourseLesson].self, forKey: .lessons)
            extras = CourseExtras(ruby: (try? values?.decode([String: String].self, forKey: .ruby)) ?? [:],
                                  pictures: (try? values?.decode([String: String].self, forKey: .pictures)) ?? [:])
        }
    }
    let version: Int
    let schemaVersion: Int
    let fixture: Bool
    let packs: [Part]
    let lessons: [ListeningLesson]?
    let tracks: [VerifiedPlaylist.Clip]
    let course: Course?
}

public struct ContentPackClient: Sendable {
    private let origin: URL

    public init(origin: URL) {
        self.origin = origin
    }

    public func archived(version: Int, owner: OwnerSession) async throws -> KnowledgePack {
        try JSONDecoder().decode(PackEnvelope.self, from: await download(owner: owner, version: version)).verified()
    }

    public func download(
        owner: OwnerSession, version: Int? = nil, allowsCellular: Bool = true,
        audioStore: OfflineAudioStore? = nil,
        progress: @Sendable (Int, Int?) async -> Void = { _, _ in }
    ) async throws -> Data {
        let path = version.map { "api/v1/content/\($0)" } ?? "api/v1/content"
        let data = try await receive(path, owner: owner, limit: 1_100_000, allowsCellular: allowsCellular, progress: progress)
        if data == Data("null".utf8) {
            guard origin.host == "127.0.0.1" || (origin.scheme == "https" && origin.absoluteString == Bundle.main.object(forInfoDictionaryKey: "HTNAPIOrigin") as? String) else { throw ContentPackError.noPack }
            let endpoint = "api/v1/content-v2"
            let headerData = try await receive(endpoint + (version.map { "/\($0)" } ?? ""), owner: owner,
                                               limit: 2_000_000, allowsCellular: allowsCellular)
            let header = try JSONDecoder().decode(CatalogHeader.self, from: headerData)
            let bytes = Data(header.manifestPayload.utf8)
            guard catalogDigest(bytes) == header.sha256 else { throw ContentPackError.invalidPack }
            let manifest = try JSONDecoder().decode(CatalogManifest.self, from: bytes)
            guard manifest.schemaVersion == 2, !manifest.fixture, (1...64).contains(manifest.packs.count),
                  manifest.version > 0, version == nil || version == manifest.version else { throw ContentPackError.invalidPack }
            let base = endpoint + "/\(manifest.version)"
            var parts: [PackEnvelope] = []
            struct Blob: Decodable { let body: String }
            var downloaded = 0
            let total = manifest.packs.reduce(0) { $0 + min(524_288, max(0, $1.bytes)) }
            for ref in manifest.packs {
                guard ref.id.range(of: #"^pack-[0-9]+$"#, options: .regularExpression) != nil else {
                    throw ContentPackError.invalidPack
                }
                let blob = try await receive(base + "/pack/" + ref.id, owner: owner,
                                             limit: 1_100_000, allowsCellular: allowsCellular)
                let payload = try JSONDecoder().decode(Blob.self, from: blob).body
                let part = PackEnvelope(schemaVersion: 1, generation: header.generation, version: manifest.version,
                                        bytes: ref.bytes, sha256: ref.sha256, payload: payload, invalidQuestionRevisions: [])
                _ = try part.verified()
                parts.append(part)
                downloaded += ref.bytes
                await progress(downloaded, total)
            }
            let payload = try JSONEncoder().encode(parts)
            let envelope = PackEnvelope(schemaVersion: 2, generation: header.generation, version: manifest.version,
                                        bytes: payload.count, sha256: catalogDigest(payload),
                                        payload: String(decoding: payload, as: UTF8.self), invalidQuestionRevisions: [], course: manifest.course?.lessons, extras: manifest.course?.extras)
            if let audioStore {
                await progress(downloaded, nil)
                let clips = manifest.tracks.map { clip in
                    let lesson = manifest.lessons?.first { $0.id == clip.id }
                    return VerifiedPlaylist.Clip(id: clip.id, language: clip.language, label: clip.label,
                        bytes: clip.bytes, sha256: clip.sha256, transcript: lesson?.content, lesson: lesson)
                }
                let playlist = VerifiedPlaylist(schemaVersion: 1, id: "catalog-\(manifest.version)",
                                                title: "Bài nghe N5–N3", clips: clips)
                try await audioStore.install(JSONEncoder().encode(playlist)) { clip in
                    try await receive(base + "/audio/" + clip.id, owner: owner,
                                      limit: clip.bytes, allowsCellular: allowsCellular)
                }
            }
            return try JSONEncoder().encode(envelope)
        }
        return data
    }

    #if DEBUG
    var fixtureProtocol: URLProtocol.Type?
    private var fixtureLoad: (@Sendable (String) async throws -> Data)?

    init(origin: URL, fixtureLoad: @escaping @Sendable (String) async throws -> Data) {
        self.origin = origin
        self.fixtureLoad = fixtureLoad
    }

    public func installLoopbackFixture(in store: ContentPackStore, owner: OwnerSession? = nil) async throws {
        try await store.installE08(loopbackSnapshot(version: nil, owner: owner))
    }

    public func restoreMissingLoopbackFixtures(_ pending: [PendingReview], in store: ContentPackStore, owner: OwnerSession? = nil) async throws {
        for row in pending where row.rejection == nil && row.event.questionRevisionId?.hasPrefix("e08-") == true {
            if await store.missingArchive(for: row.event) {
                try await restoreLoopbackFixture(for: row.event, in: store, owner: owner)
            }
        }
    }

    public func restoreLoopbackFixture(for event: SyncReviewEvent, in store: ContentPackStore, owner: OwnerSession? = nil) async throws {
        let incoming = try await loopbackSnapshot(version: event.contentVersion, owner: owner)
        try await store.restoreE08(incoming, for: event)
    }

    private func loopbackSnapshot(version: Int?, owner: OwnerSession?) async throws -> E08FixtureStore.Snapshot {
        guard origin.scheme == "http", origin.host == "127.0.0.1" else { throw ContentPackError.downloadFailed }
        func load(_ path: String, limit: Int = 1_100_000) async throws -> Data {
            if let fixtureLoad { return try await fixtureLoad(path) }
            return try await receive(path, owner: owner, limit: limit, allowsCellular: false)
        }
        let path = "api/v1/content-v2"
        let response = try await load(version.map { "\(path)/\($0)" } ?? path)
        let refs = try E08FixtureRelease.references(response)
        if let version, version != refs.version { throw ContentPackError.invalidPack }
        var packs: [String: Data] = [:], audio: [String: Data] = [:]
        for id in refs.packs {
            packs[id] = try await load("\(path)/\(refs.version)/pack/\(id)")
        }
        for id in refs.tracks {
            audio[id] = try await load("\(path)/\(refs.version)/audio/\(id)", limit: 380_000)
        }
        return .init(response: response, packResponses: packs, audio: audio)
    }
    #endif

    public func audioManifest(owner: OwnerSession, allowsCellular: Bool) async throws -> Data {
        try await receive("api/v1/content/audio", owner: owner, limit: 16_384, allowsCellular: allowsCellular)
    }

    public func audioClip(_ track: VerifiedPlaylist.Clip, owner: OwnerSession, allowsCellular: Bool) async throws -> Data {
        try await receive("api/v1/content/audio/" + track.id, owner: owner, limit: track.bytes, allowsCellular: allowsCellular)
    }

    private func receive(
        _ path: String, owner: OwnerSession?, limit: Int, allowsCellular: Bool,
        progress: @Sendable (Int, Int?) async -> Void = { _, _ in }
    ) async throws -> Data {
        var request = URLRequest(url: origin.appendingPathComponent(path),
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        if let owner { request.setValue("Bearer " + owner.accessToken, forHTTPHeaderField: "Authorization") }
        let configuration = URLSessionConfiguration.ephemeral
        #if DEBUG
        if let fixtureProtocol { configuration.protocolClasses = [fixtureProtocol] }
        #endif
        configuration.allowsCellularAccess = allowsCellular
        let session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (stream, response) = try await session.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              response.expectedContentLength <= Int64(limit) else { throw ContentPackError.downloadFailed }
        let expected = response.expectedContentLength > 0 ? Int(response.expectedContentLength) : nil
        var data = Data()
        for try await byte in stream {
            guard data.count < limit else { throw ContentPackError.invalidPack }
            data.append(byte)
            if data.count.isMultiple(of: 16_384) { await progress(data.count, expected) }
        }
        await progress(data.count, expected)
        return data
    }
}
