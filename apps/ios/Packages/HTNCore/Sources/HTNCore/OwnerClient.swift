import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public struct OwnerSession: Decodable, Sendable {
    public let ownerId: UUID
    public let accessToken: String
    public internal(set) var email: String? = nil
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

    public func login(email: String, password: String, store: (any RefreshStore)? = nil) async throws -> OwnerSession {
        let data = try await post("auth/login", body: ["email": email, "password": password])
        return try accept(data, store: store)
    }

    public func restore(_ id: UUID, store: any RefreshStore) async throws -> OwnerSession? {
        guard let token = try store.read(id) else { return nil }
        do {
            let data = try await post("auth/refresh", body: ["refreshToken": token])
            return try accept(data, store: store, expected: id)
        } catch let error as OwnerRequestError where error.status == 401 {
            try store.write(nil, for: id)
            throw error
        }
    }

    private func accept(_ data: Data, store: (any RefreshStore)?, expected: UUID? = nil) throws -> OwnerSession {
        struct Grant: Decodable { let access: String; let refreshToken: String? }
        let grant = try JSONDecoder().decode(Grant.self, from: data)
        let session = try JSONDecoder().decode(OwnerSession.self, from: data)
        guard grant.access == "owner", expected == nil || (expected == session.ownerId && grant.refreshToken?.isEmpty == false) else {
            throw OwnerRequestError(status: expected == nil ? 403 : 401, code: "FORBIDDEN")
        }
        try store?.write(grant.refreshToken, for: session.ownerId)
        return session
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

    public func synchronize(store: SQLiteSyncStore, in local: SyncSession, using owner: OwnerSession) async throws {
        guard local.ownerId == owner.ownerId.uuidString.lowercased() else { throw SyncStoreError.invalidAccount }
        while let batch = try await store.batch(local) {
            let data = try await post("sync/push", body: batch, bearer: owner.accessToken)
            try await store.acknowledge(JSONDecoder().decode(SyncAck.self, from: data), for: batch, in: local)
        }
        var cursor = try await store.read(local).cursor
        var retained = cursor == nil
        while true {
            var query = cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? []
            if retained { query.append(URLQueryItem(name: "retained", value: "true")) }
            let data: Data
            do {
                data = try await get("sync/pull", query: query, bearer: owner.accessToken)
            } catch let error as OwnerRequestError where error.status == 410 && !retained {
                do {
                    let data = try await get("sync/snapshot", bearer: owner.accessToken)
                    try await store.install(JSONDecoder().decode(SyncSnapshot.self, from: data), from: cursor, in: local)
                    return
                } catch let error as OwnerRequestError where error.code == "SNAPSHOT_UNAVAILABLE" {
                    retained = true
                    continue
                }
            }
            let page = try JSONDecoder().decode(SyncPullPage.self, from: data)
            try await store.apply(page, in: local)
            if !page.hasMore { return }
            cursor = page.nextCursor
            retained = true
        }
    }

    /// Failures leave the choices waiting on this device.
    public func synchronizeCourse(store: SQLiteSyncStore, in local: SyncSession, using owner: OwnerSession) async throws {
        guard local.ownerId == owner.ownerId.uuidString.lowercased() else { throw SyncStoreError.invalidAccount }
        var batch = try await store.course(local).batch
        while true {
            let sent = batch.changes
            let page = try JSONDecoder().decode(CoursePage.self, from: await post("sync/course", body: batch, bearer: owner.accessToken))
            batch = try await store.changeCourse(in: local) { $0.apply(page, sent: sent) }.batch
            if !page.more && batch.changes.isEmpty { return }
        }
    }

    public func saveRetention(_ retention: Double, id: UUID, using owner: OwnerSession) async throws {
        struct Request: Encodable {
            let configId: UUID
            let retention: Double
        }
        _ = try await post("sync/memory/config", body: Request(configId: id, retention: retention), bearer: owner.accessToken)
    }

    public func undoReview(_ eventId: String, using owner: OwnerSession) async throws {
        _ = try await post("sync/memory/undo", body: ["eventId": eventId], bearer: owner.accessToken)
    }

    private func get(_ path: String, query: [URLQueryItem] = [], bearer: String) async throws -> Data {
        var parts = URLComponents(url: origin.appendingPathComponent("api/v1/" + path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { parts.queryItems = query }
        return try await send(parts.url!, body: nil, bearer: bearer)
    }

    private func post(_ path: String, body: some Encodable, bearer: String? = nil) async throws -> Data {
        try await send(origin.appendingPathComponent("api/v1/" + path), body: JSONEncoder().encode(body), bearer: bearer)
    }

    private func send(_ url: URL, body: Data?, bearer: String?) async throws -> Data {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        let (data, status) = try await transport(request)
        guard (200...299).contains(status) else {
            let error = try? JSONDecoder().decode([String: String].self, from: data)
            throw OwnerRequestError(status: status, code: error?["code"])
        }
        return data
    }
}

public struct OwnerRequestError: Error, Equatable, Sendable {
    public let status: Int
    public let code: String?
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
