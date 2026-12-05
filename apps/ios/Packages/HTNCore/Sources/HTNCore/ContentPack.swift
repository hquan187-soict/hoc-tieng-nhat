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

private struct PackEnvelope: Codable {
    let schemaVersion: Int
    let generation: Int
    let version: Int
    let bytes: Int
    let sha256: String
    let payload: String
    let invalidQuestionRevisions: [String]?

    func verified() throws -> KnowledgePack {
        let data = Data(payload.utf8)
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
                  entry.visibility == "public" && entry.source.license == "FIXTURE"
                      && entry.source.url.hasPrefix("https://fixtures.example.invalid/")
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
            if incoming.generation == state.seenGeneration && incoming.sha256 == state.active.sha256 {
                try commit(State(active: incoming, previous: state.previous, seenGeneration: state.seenGeneration))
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

public struct ContentPackClient: Sendable {
    private let origin: URL

    public init(origin: URL) {
        self.origin = origin
    }

    public func archived(version: Int) async throws -> KnowledgePack {
        try JSONDecoder().decode(PackEnvelope.self, from: await download(version: version)).verified()
    }

    public func download(
        version: Int? = nil, allowsCellular: Bool = true,
        progress: @Sendable (Int, Int?) async -> Void = { _, _ in }
    ) async throws -> Data {
        let path = version.map { "api/v1/content/\($0)" } ?? "api/v1/content"
        let data = try await receive(path, limit: 1_100_000, allowsCellular: allowsCellular, progress: progress)
        if data == Data("null".utf8) { throw ContentPackError.noPack }
        return data
    }

    public func audioManifest(allowsCellular: Bool) async throws -> Data {
        try await receive("api/v1/content/audio", limit: 16_384, allowsCellular: allowsCellular)
    }

    public func audioClip(_ track: VerifiedPlaylist.Clip, allowsCellular: Bool) async throws -> Data {
        try await receive("api/v1/content/audio/" + track.id, limit: track.bytes, allowsCellular: allowsCellular)
    }

    private func receive(
        _ path: String, limit: Int, allowsCellular: Bool,
        progress: @Sendable (Int, Int?) async -> Void = { _, _ in }
    ) async throws -> Data {
        let request = URLRequest(url: origin.appendingPathComponent(path),
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        let configuration = URLSessionConfiguration.ephemeral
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
