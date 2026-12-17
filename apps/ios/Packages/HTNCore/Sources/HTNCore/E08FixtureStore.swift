import Foundation

/// Single-writer fixture only. The caller supplies a file in an isolated test directory.
struct E08FixtureStore {
    struct Snapshot: Codable, Equatable {
        let response: Data
        let packResponses: [String: Data]
        let audio: [String: Data]

        func verified() throws -> E08FixtureRelease {
            try E08FixtureRelease(response: response, packResponses: packResponses, audio: audio)
        }
    }

    let file: URL

    func archiveURL(_ version: Int) -> URL {
        file.appendingPathExtension("v\(version)")
    }

    // A missing archive must not supply its own expected digest.
    private func pin(_ version: Int) -> URL {
        archiveURL(version).appendingPathExtension("sha256")
    }

    private func archive(_ incoming: Snapshot, for event: SyncReviewEvent? = nil) throws {
        let release = try incoming.verified()
        let url = archiveURL(release.version)
        let digest = Data(release.manifestDigest.utf8)
        let expected = pin(release.version)
        if let event {
            guard release.version == event.contentVersion, release.bindings.contains(where: {
                $0.shortID == event.questionRevisionId && $0.unit == event.memoryUnitId && $0.mode == event.mode
            }) else { throw ContentPackError.invalidPack }
        }
        if event != nil || FileManager.default.fileExists(atPath: expected.path) {
            guard try Data(contentsOf: expected) == digest else { throw ContentPackError.invalidPack }
        }
        if FileManager.default.fileExists(atPath: url.path) {
            let saved = try E08FixtureStore(file: url).active().release
            guard saved.manifestDigest == release.manifestDigest else { throw ContentPackError.invalidPack }
        } else {
            try write(incoming, to: url)
        }
        if event == nil { try digest.write(to: expected, options: .atomic) }
    }

    // nil is a skipped answer. A missing revision or invalid selection must not become a skip.
    func archivedChoice(version: Int, key: String, selected: Int?) throws -> String? {
        let release = try E08FixtureStore(file: archiveURL(version)).active().release
        guard release.version == version,
              try Data(contentsOf: pin(version)) == Data(release.manifestDigest.utf8)
        else { throw ContentPackError.invalidPack }
        for form in release.sets {
            for item in form.items where key == "\(version)/\(form.id)/\(form.revision)/\(item.id)" {
                guard let selected else { return nil }
                guard item.options.indices.contains(selected) else { throw ContentPackError.invalidPack }
                return item.options[selected]
            }
        }
        throw ContentPackError.invalidPack
    }

    func restore(_ incoming: Snapshot, for event: SyncReviewEvent) throws {
        try archive(incoming, for: event)
    }

    func binding(for event: SyncReviewEvent) throws -> E08FixtureRelease.Binding? {
        let url = archiveURL(event.contentVersion)
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let release = try E08FixtureStore(file: url).active().release
        return release.bindings.first {
            $0.version == event.contentVersion && $0.shortID == event.questionRevisionId &&
            $0.mode == event.mode && $0.unit == event.memoryUnitId
        }
    }

    func install(_ incoming: Snapshot) throws {
        try archive(incoming)
        try write(incoming, to: file)
    }

    private func write(_ incoming: Snapshot, to file: URL) throws {
        // Replace all original response bytes together, never a pointer to a partial download.
        let encoder = PropertyListEncoder()
        encoder.outputFormat = .binary
        try encoder.encode(incoming).write(to: file, options: .atomic)
    }

    func active() throws -> (release: E08FixtureRelease, snapshot: Snapshot) {
        let snapshot = try PropertyListDecoder().decode(Snapshot.self, from: Data(contentsOf: file))
        return (try snapshot.verified(), snapshot)
    }
}
