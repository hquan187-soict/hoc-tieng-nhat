#if DEBUG
import CryptoKit
import Foundation
import Testing
@testable import HTNCore

// Intercept only the ephemeral session created by this test's client.
private final class OwnerFixture: URLProtocol, @unchecked Sendable {
    static let owner = OwnerSession(ownerId: UUID(), accessToken: UUID().uuidString)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, url.host == "127.0.0.1", request.httpMethod == "GET",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer " + Self.owner.accessToken else {
            client?.urlProtocol(self, didFailWithError: URLError(.userAuthenticationRequired))
            return
        }
        let data = Data(url.path.utf8)
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                       headerFields: ["Content-Length": String(data.count)])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
}

@Test func ownerContentDownloadsUseCurrentSession() async throws {
    var client = ContentPackClient(origin: URL(string: "http://127.0.0.1:8787")!)
    client.fixtureProtocol = OwnerFixture.self
    let owner = OwnerFixture.owner
    let current = try await client.download(owner: owner)
    let archive = try await client.download(owner: owner, version: 2)
    let manifest = try await client.audioManifest(owner: owner, allowsCellular: false)
    let clip = VerifiedPlaylist.Clip(id: "tone", language: "ja", label: "Fixture", bytes: 64, sha256: "")
    let audio = try await client.audioClip(clip, owner: owner, allowsCellular: false)
    #expect(current == Data("/api/v1/content".utf8))
    #expect(archive == Data("/api/v1/content/2".utf8))
    #expect(manifest == Data("/api/v1/content/audio".utf8))
    #expect(audio == Data("/api/v1/content/audio/tone".utf8))
}

/// The access token carries the release to serve, so parallel tests share no state.
private final class CatalogFixture: URLProtocol, @unchecked Sendable {
    struct Release: Codable { var version = 1, generation = 1, course: String?, ids = ["a", "b", "g"] }
    private struct Payload: Encodable { let schemaVersion = 1, version: Int, entries: [KnowledgeEntry] }

    static func owner(_ release: Release) throws -> OwnerSession {
        OwnerSession(ownerId: UUID(), accessToken: try JSONEncoder().encode(release).base64EncodedString())
    }

    private static func digest(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

    static func body(_ path: String, _ release: Release) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let pack = try encoder.encode(Payload(version: release.version, entries: release.ids.map { courseEntry($0) }))
        switch path {
        case "/api/v1/content": return Data("null".utf8)
        case "/api/v1/content-v2":
            let course = release.course.map { ",\"course\":" + $0 } ?? ""
            let manifest = """
                {"schemaVersion":2,"version":\(release.version),"fixture":false,"tracks":[],"packs":[{"id":"pack-1","bytes":\(pack.count),"sha256":"\(digest(pack))"}]\(course)}
                """
            return try JSONSerialization.data(withJSONObject: ["generation": release.generation, "manifestPayload": manifest, "sha256": digest(Data(manifest.utf8))])
        default: return try JSONEncoder().encode(["body": String(decoding: pack, as: UTF8.self)])
        }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        guard let url = request.url, let token = request.value(forHTTPHeaderField: "Authorization")?.dropFirst(7),
              let release = Data(base64Encoded: String(token)).flatMap({ try? JSONDecoder().decode(Release.self, from: $0) }),
              let data = try? Self.body(url.path, release) else { return client!.urlProtocol(self, didFailWithError: URLError(.badServerResponse)) }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    static func download(_ release: Release) async throws -> Data {
        var client = ContentPackClient(origin: URL(string: "http://127.0.0.1:8787")!)
        client.fixtureProtocol = CatalogFixture.self
        return try await client.download(owner: owner(release))
    }

    /// The same release as an older app stored it: no lesson table, and its own encoding of the same parts.
    static func olderDownload(_ release: Release) async throws -> Data {
        var envelope = try #require(JSONSerialization.jsonObject(with: await download(release)) as? [String: Any])
        let payload = Data((try #require(envelope["payload"] as? String) + " ").utf8)
        envelope["course"] = nil
        envelope["payload"] = String(decoding: payload, as: UTF8.self)
        envelope["bytes"] = payload.count
        envelope["sha256"] = digest(payload)
        return try JSONSerialization.data(withJSONObject: envelope)
    }
}

private func courseStore(_ body: (ContentPackStore, URL) async throws -> Void) async throws {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("htn-course-\(UUID()).json")
    defer { try? FileManager.default.removeItem(at: file) }
    try await body(ContentPackStore(file: file), file)
}

private let twoLessons = """
    {"lessons":[{"n":2,"level":"N5","title":"Bài hai","ja":"二","items":["b","gone","g"]},{"n":1,"level":"N5","title":"Bài một","ja":"一","items":["a"]}]}
    """

@Test func catalogLessonsSurviveReopeningTheStore() async throws {
    try await courseStore { store, file in
        try await store.install(CatalogFixture.download(.init(course: twoLessons)))
        let lessons = try #require(await ContentPackStore(file: file).active()?.lessons)
        #expect(lessons == [.init(n: 1, level: "N5", title: "Bài một", ja: "一", items: ["a"]),
                            .init(n: 2, level: "N5", title: "Bài hai", ja: "二", items: ["b", "g"])])
    }
}

@Test(arguments: [
    nil, "null", "[]", #"{"lessons":[]}"#, #"{"lessons":"x"}"#,
    #"{"lessons":[{"n":1,"level":"N5","title":"","ja":"","items":["a"]},{"n":1,"level":"N5","title":"","ja":"","items":["b"]}]}"#,
    #"{"lessons":[{"n":1,"level":"N1","title":"","ja":"","items":["a"]}]}"#,
    #"{"lessons":[{"n":1,"level":"N5","title":"","ja":"","items":["a",2]}]}"#,
    #"{"lessons":[{"n":0,"level":"N5","title":"","ja":"","items":["a"]}]}"#,
] as [String?])
func aMissingOrBrokenLessonTableKeepsTheItems(course: String?) async throws {
    try await courseStore { store, _ in
        let pack = try await store.install(CatalogFixture.download(.init(course: course)))
        #expect(pack.lessons == nil)
        #expect(pack.entries.map(\.id) == ["a", "b", "g"])
    }
}

@Test func theSameReleaseDownloadedAgainGainsItsLessons() async throws {
    try await courseStore { store, _ in
        try await store.install(CatalogFixture.download(.init()))
        let saved = CatalogFixture.Release(version: 2, generation: 2, course: twoLessons)
        #expect(try await store.install(CatalogFixture.olderDownload(saved)).lessons == nil)
        #expect(try await store.install(CatalogFixture.download(saved)).lessons?.count == 2)
        #expect(try await store.active()?.lessons?.count == 2)
        let older = try #require(await store.rollback())
        #expect(older.version == 1 && older.lessons == nil)
        // Going back is not a dead end: the learner can download the current release again.
        #expect(try await store.install(CatalogFixture.download(saved)).lessons?.count == 2)
        #expect(try await store.rollback()?.version == 1)
    }
}

@Test func returningToAReleaseWithoutLessonsDropsThem() async throws {
    try await courseStore { store, _ in
        try await store.install(CatalogFixture.download(.init(version: 2, generation: 2, course: twoLessons)))
        #expect(try await store.install(CatalogFixture.download(.init(version: 1, generation: 3))).lessons == nil)
        #expect(try await store.active()?.lessons == nil)
    }
}

@Test func pendingMfaDoesNotActivateLocalOwner() async throws {
    let client = OwnerClient(origin: URL(string: "http://127.0.0.1")!) { _ in
        let data = try JSONEncoder().encode(["ownerId": UUID().uuidString, "accessToken": "fixture", "access": "needs_mfa"])
        return (data, 200)
    }
    await #expect(throws: OwnerRequestError.self) {
        try await client.login(email: "owner@example.invalid", password: "fixture")
    }
}
#endif

#if DEBUG
private final class FakeRefreshStore: RefreshStore, @unchecked Sendable {
    private var values: [UUID: String] = [:]
    func read(_ id: UUID) -> String? { values[id] }
    func write(_ value: String?, for id: UUID) { values[id] = value }
}

@Test func restoreRotatesAndClearsOnlyOnRejection() async throws {
    let id = UUID()
    let store = FakeRefreshStore()
    store.write("first", for: id)
    let origin = URL(string: "http://127.0.0.1")!
    let offline = OwnerClient(origin: origin) { _ in throw URLError(.notConnectedToInternet) }
    await #expect(throws: URLError.self) { try await offline.restore(id, store: store) }
    #expect(store.read(id) == "first")
    let client = OwnerClient(origin: origin) { request in
        #expect(request.url?.query == nil)
        let body = try JSONDecoder().decode([String:String].self, from: request.httpBody!)
        guard body["refreshToken"] == "first" else { return (Data(), 401) }
        return (try JSONEncoder().encode(["ownerId": id.uuidString, "accessToken": "fixture",
                                          "access": "owner", "refreshToken": "second"]), 200)
    }
    let session = try await client.restore(id, store: store)
    #expect(session?.ownerId == id)
    #expect(store.read(id) == "second")
    await #expect(throws: OwnerRequestError.self) { try await client.restore(id, store: store) }
    #expect(store.read(id) == nil)
}
#endif
