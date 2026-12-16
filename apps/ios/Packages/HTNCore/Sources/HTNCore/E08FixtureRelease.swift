import CryptoKit
import Foundation

/// Pure reader for the loopback fixture contract in 20261209000100. No activation or storage.
struct E08FixtureRelease: Sendable {
    let version: Int
    let manifestDigest: String
    let generation: Int
    let packs: [KnowledgePack]
    let sets: [Form]
    let tracks: [Track]
    let invalidated: [String]
    let bindings: [Binding]

    struct Binding: Decodable, Equatable, Sendable {
        let version: Int
        let key, shortID, unit: String
        let mode: SyncReviewEvent.Mode
    }

    struct Track: Decodable, Equatable, Sendable {
        let id, sha256, credit, license: String
        let bytes: Int
    }

    struct Form: Decodable, Equatable, Sendable {
        let id, revision, level: String
        var items: [Item]
    }

    struct Item: Decodable, Equatable, Sendable {
        let id, skill, prompt, explanation: String
        let options: [String]
        let correct: Int
        let audio, trackId: String?
        var passage, entryId: String?
        var source: [String: String]?
    }

    private static func validCorrection(_ value: String) -> Bool {
        let parts = value.split(separator: "/", omittingEmptySubsequences: false)
        return parts.count == 4 && parts[0].wholeMatch(of: /[1-9][0-9]{0,8}/) != nil
            && parts[2].wholeMatch(of: /r[1-9][0-9]{0,8}/) != nil
            && validID(String(parts[1])) && validID(String(parts[3]))
    }

    private struct PackRef: Decodable, Equatable {
        let id, sha256: String
        let bytes: Int
    }

    private struct Manifest: Decodable, Equatable {
        let fixture: Bool
        let schemaVersion, version: Int
        let packs: [PackRef]
        let tracks: [Track]
        let sets: [Form]
        let bindings: [Binding]?
    }

    private struct Response: Decodable {
        let version, generation, packCount: Int
        let manifestPayload, sha256: String
        let manifest: Manifest
        let sets: [Form]
        let invalidated: [String]
    }

    private struct PackResponse: Decodable {
        let body, sha256: String
        let bytes: Int
    }

    private static func checkedHeader(_ response: Data) throws -> Response {
        let decoder = JSONDecoder()
        let header = try decoder.decode(Response.self, from: response)
        let payload = Data(header.manifestPayload.utf8)
        guard digest(payload) == header.sha256 else { throw ContentPackError.invalidPack }
        let manifest = try decoder.decode(Manifest.self, from: payload)
        // Codable ignores unknown keys. Keep the five-field shape in sync with the SQL comparison.
        if let rows = manifest.bindings {
            guard let raw = try JSONSerialization.jsonObject(with: payload) as? [String: Any],
                  let objects = raw["bindings"] as? [[String: Any]], objects.count == rows.count,
                  objects.allSatisfy({ $0.count == 5 }) else { throw ContentPackError.invalidPack }
        }
        guard manifest == header.manifest, manifest.fixture, manifest.schemaVersion == 2,
              (1...999_999_999).contains(manifest.version), manifest.version == header.version,
              (1...Int(Int32.max)).contains(header.generation), header.packCount == manifest.packs.count,
              Set(header.invalidated).count == header.invalidated.count,
              header.invalidated.allSatisfy(Self.validCorrection),
              (2...64).contains(header.packCount), (1...9).contains(manifest.sets.count),
              manifest.tracks.count <= 60,
              validIDs(manifest.packs.map(\.id)), validIDs(manifest.tracks.map(\.id)),
              validIDs(manifest.sets.map(\.id)) else { throw ContentPackError.invalidPack }

        return header
    }

    static func references(_ response: Data) throws -> (version: Int, packs: [String], tracks: [String]) {
        let m = try checkedHeader(response).manifest
        return (m.version, m.packs.map(\.id), m.tracks.map(\.id))
    }

    // Exact HTTP response bodies keyed by reference ID. Pack responses are JSON, audio is raw WAV.
    init(response: Data, packResponses: [String: Data], audio: [String: Data]) throws {
        let decoder = JSONDecoder()
        let header = try Self.checkedHeader(response)
        let manifest = header.manifest
        guard packResponses.count == header.packCount, audio.count == manifest.tracks.count
        else { throw ContentPackError.invalidPack }
        let verified = try manifest.packs.map { ref -> KnowledgePack in
            guard let raw = packResponses[ref.id] else { throw ContentPackError.invalidPack }
            let pack = try decoder.decode(PackResponse.self, from: raw)
            guard pack.bytes == ref.bytes, pack.sha256 == ref.sha256 else { throw ContentPackError.invalidPack }
            // v2 wraps schema-1 payloads. The existing verifier hashes UTF-8 and checks the inner version.
            return try PackEnvelope(schemaVersion: 1, generation: header.generation, version: manifest.version,
                                    bytes: ref.bytes, sha256: ref.sha256, payload: pack.body,
                                    invalidQuestionRevisions: nil).verified()
        }
        let entries = verified.flatMap(\.entries)
        let senses = entries.flatMap(\.senses)
        guard validIDs(entries.map(\.id)), validIDs(senses.map(\.id)), validIDs(senses.map(\.unitId)),
              validIDs(entries.flatMap { ($0.questions ?? []).map(\.id) }) else { throw ContentPackError.invalidPack }
        for track in manifest.tracks {
            guard track.license == "FIXTURE", text(track.credit, 200), let wav = audio[track.id],
                  (45...380_000).contains(track.bytes), wav.count == track.bytes,
                  wav.starts(with: "RIFF".utf8), wav.dropFirst(8).starts(with: "WAVE".utf8),
                  digest(wav) == track.sha256 else { throw ContentPackError.invalidPack }
        }
        let byID = Dictionary(uniqueKeysWithValues: entries.map { ($0.id, $0) })
        bindings = try Self.checkBindings(manifest, entries: byID)
        var unused = Set(audio.keys)
        var projected = manifest.sets
        for index in projected.indices {
            try projected[index].resolve(entries: byID, unused: &unused)
        }
        guard unused.isEmpty, projected == header.sets else { throw ContentPackError.invalidPack }
        manifestDigest = header.sha256
        version = manifest.version
        generation = header.generation
        packs = verified
        sets = projected
        tracks = manifest.tracks
        invalidated = header.invalidated
    }

    // The loopback fixture reserves one listening ID per test version.
    // Resolve before entryId is removed from the public projection.
    private static func checkBindings(_ manifest: Manifest, entries: [String: KnowledgeEntry]) throws -> [Binding] {
        let version = manifest.version
        var expected: [Binding] = []
        for form in manifest.sets {
            for item in form.items where item.skill == "listening" {
                guard (1...3).contains(version), form.id == "p14-fixture-e08", form.revision == "r\(version)",
                      item.id == "listening", item.entryId == "p14-synthetic-b",
                      let id = item.entryId, let entry = entries[id], entry.senses.count == 1
                else { throw ContentPackError.invalidPack }
                expected.append(Binding(version: version, key: "\(version)/\(form.id)/\(form.revision)/\(item.id)",
                                        shortID: "e08-10000000-0000-4000-8000-00000000000\(version)",
                                        unit: entry.senses[0].unitId, mode: .recognition))
            }
        }
        guard (manifest.bindings ?? []) == expected else { throw ContentPackError.invalidPack }
        return expected
    }
}

private extension E08FixtureRelease.Form {
    // Rebuild the public item projection instead of trusting a second, unhashed answer key.
    mutating func resolve(entries: [String: KnowledgeEntry], unused: inout Set<String>) throws {
        let skills = ["recall", "grammar", "reading", "listening"]
        guard revision.wholeMatch(of: /r[1-9][0-9]{0,8}/) != nil, (1...100).contains(items.count),
              validIDs(items.map(\.id)) else { throw ContentPackError.invalidPack }
        var previous = 0
        for i in items.indices {
            var q = items[i]
            guard let rank = skills.firstIndex(of: q.skill), rank >= previous,
                  let id = q.entryId, let entry = entries[id], entry.level == level,
                  text(q.prompt, 500), text(q.explanation, 500), q.options.count == 3,
                  q.options.allSatisfy({ text($0, 500) }), q.options.indices.contains(q.correct),
                  Set(q.options.map { $0.trimmingCharacters(in: .whitespaces).lowercased() }).count == 3
            else { throw ContentPackError.invalidPack }
            previous = rank
            if q.skill == "reading" {
                guard text(q.passage ?? "", 3000) else { throw ContentPackError.invalidPack }
            } else { q.passage = nil }
            if q.skill == "listening" {
                guard text(q.audio ?? "", 3000), let track = q.trackId, unused.remove(track) != nil
                else { throw ContentPackError.invalidPack }
            } else if q.trackId != nil || q.audio != nil { throw ContentPackError.invalidPack }
            q.entryId = nil
            q.source = ["url": entry.source.url, "license": entry.source.license, "attribution": entry.source.attribution]
            items[i] = q
        }
    }
}

private func digest(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

private func validID(_ id: String) -> Bool {
    id.wholeMatch(of: /[A-Za-z0-9][A-Za-z0-9_-]{0,63}/) != nil
}

private func validIDs(_ ids: [String]) -> Bool {
    Set(ids).count == ids.count && ids.allSatisfy(validID)
}

private func text(_ value: String, _ limit: Int) -> Bool {
    (1...limit).contains(value.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count)
}
