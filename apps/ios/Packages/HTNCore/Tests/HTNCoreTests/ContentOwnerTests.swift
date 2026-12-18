#if DEBUG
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
