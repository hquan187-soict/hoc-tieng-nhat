import CryptoKit
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct ListeningLesson: Codable, Sendable {
    public struct Segment: Codable, Sendable {
        public struct Word: Codable, Sendable {
            public let text: String
            public let reading: String?
        }
        public let text: String
        public let start, end: Double
        public let ruby: [Word]?
    }
    public let id, level, content, question, answer, explanation: String
    public let choices: [String]
    public let segments: [Segment]?

    public func sentence(at time: Double) -> Segment? {
        segments?.first { $0.start <= time && time < $0.end }
    }

    var valid: Bool {
        guard let segments else { return true }
        var end = 0.0
        for part in segments {
            guard part.start == end, part.end > end, !part.text.isEmpty,
                  part.ruby?.map(\.text).joined() ?? part.text == part.text else { return false }
            end = part.end
        }
        return !segments.isEmpty && segments.map(\.text).joined() == content
    }
}

public struct VerifiedPlaylist: Codable, Sendable {
    public struct Clip: Codable, Sendable, Identifiable {
        public let id: String
        public let language: String
        public let label: String
        public let bytes: Int
        let sha256: String
        public var transcript: String? = nil
        public var lesson: ListeningLesson? = nil

        func validate(_ data: Data) -> Bool {
            data.count == bytes && SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() == sha256
        }
    }

    let schemaVersion: Int
    public let id: String
    public let title: String
    public let clips: [Clip]

    static func decode(_ data: Data) throws -> Self {
        let value = try JSONDecoder().decode(Self.self, from: data)
        func token(_ id: String) -> Bool {
            id.range(of: #"^[a-z0-9][a-z0-9-]{0,63}$"#, options: .regularExpression) != nil
        }
        guard value.schemaVersion == 1, token(value.id), (1...100).contains(value.title.count),
              !value.clips.isEmpty, value.clips.count <= (value.id.hasPrefix("catalog-") ? 180 : 12),
              Set(value.clips.map(\.id)).count == value.clips.count,
              value.clips.reduce(0, { $0 + min(max(0, $1.bytes), 2_000_001) }) <= 12_000_000,
              value.clips.allSatisfy({
                  ($0.lesson?.valid ?? true) && token($0.id) && (1...100).contains($0.label.count) && ["ja-JP", "vi-VN"].contains($0.language) &&
                  (44...2_000_000).contains($0.bytes) &&
                  $0.sha256.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil
              }) else { throw ContentPackError.invalidPack }
        return value
    }
}

public actor OfflineAudioStore {
    private let root: URL
    private var installing = false

    public init(directory: URL) { root = directory }

    public func active() throws -> VerifiedPlaylist? {
        guard let data = try? Data(contentsOf: root.appendingPathComponent("active.json")) else { return nil }
        return try VerifiedPlaylist.decode(data)
    }

    public func clip(_ track: VerifiedPlaylist.Clip) throws -> Data {
        let data = try Data(contentsOf: filename(track))
        guard track.validate(data) else { throw ContentPackError.invalidPack }
        return data
    }

    @discardableResult
    public func install(
        _ manifest: Data, load: @Sendable (VerifiedPlaylist.Clip) async throws -> Data
    ) async throws -> VerifiedPlaylist {
        guard !installing else { throw ContentPackError.downloadFailed }
        installing = true
        defer { installing = false }
        let incoming = try VerifiedPlaylist.decode(manifest)
        let previous = try active()
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        for track in incoming.clips {
            try Task.checkCancellation()
            if (try? clip(track)) == nil {
                let body = try await load(track)
                guard track.validate(body) else { throw ContentPackError.invalidPack }
                try body.write(to: filename(track), options: .atomic)
            }
        }
        try Task.checkCancellation()
        try manifest.write(to: root.appendingPathComponent("active.json"), options: .atomic)
        let keeping = Set(incoming.clips.map(filename))
        for old in previous?.clips.map(filename) ?? [] where !keeping.contains(old) {
            try? FileManager.default.removeItem(at: old)
        }
        return incoming
    }

    private func filename(_ track: VerifiedPlaylist.Clip) -> URL {
        root.appendingPathComponent(track.sha256 + ".wav")
    }
}
