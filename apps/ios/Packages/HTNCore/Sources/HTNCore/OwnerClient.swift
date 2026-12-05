import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct OwnerSession: Decodable, Sendable {
    public let ownerId: UUID
    public let accessToken: String
}

public struct OwnerClient: Sendable {
    private let origin: URL
    private let transport: @Sendable (URLRequest) async throws -> (Data, Int)

    public init(origin: URL) {
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
        self.init(origin: origin) { request in
            let (data, response) = try await session.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        }
    }

    init(origin: URL, transport: @escaping @Sendable (URLRequest) async throws -> (Data, Int)) {
        self.origin = origin
        self.transport = transport
    }

    public func login(email: String, password: String) async throws -> OwnerSession {
        let data = try await post("auth/login", body: ["email": email, "password": password])
        return try JSONDecoder().decode(OwnerSession.self, from: data)
    }

    public func logout(_ session: OwnerSession) async throws {
        _ = try await post("auth/logout", body: [String: String](), bearer: session.accessToken)
    }

    public func importGuest(store: SQLiteSyncStore, in local: SyncSession, using owner: OwnerSession) async throws {
        guard local.ownerId == owner.ownerId.uuidString.lowercased() else { throw SyncStoreError.invalidAccount }
        while let batch = try await store.guestBatch(for: local) {
            let data = try await post("sync/push", body: batch, bearer: owner.accessToken)
            let acknowledgement = try JSONDecoder().decode(SyncAck.self, from: data)
            try await store.acknowledgeGuest(acknowledgement, for: batch, in: local)
        }
    }

    private func post(_ path: String, body: some Encodable, bearer: String? = nil) async throws -> Data {
        var request = URLRequest(url: origin.appendingPathComponent("api/v1/" + path),
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONEncoder().encode(body)
        let (data, status) = try await transport(request)
        guard (200...299).contains(status) else { throw OwnerRequestError(status: status) }
        return data
    }
}

public struct OwnerRequestError: Error, Equatable, Sendable {
    public let status: Int
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
