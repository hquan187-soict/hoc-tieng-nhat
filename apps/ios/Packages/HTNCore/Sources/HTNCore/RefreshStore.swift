import Foundation
import Security

public protocol RefreshStore: Sendable {
    func read(_ id: UUID) throws -> String?
    func write(_ value: String?, for id: UUID) throws
}

public struct KeychainRefreshStore: RefreshStore {
    private let service: String
    public init(service: String = "dev.hoctiengnhat.app.refresh") { self.service = service }

    private func query(_ id: UUID) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: id.uuidString]
    }

    public func read(_ id: UUID) throws -> String? {
        var request = query(id)
        request[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
        return String(data: data, encoding: .utf8)
    }

    public func write(_ value: String?, for id: UUID) throws {
        let request = query(id)
        var status: OSStatus
        if let value {
            let attributes: [String: Any] = [
                kSecValueData as String: Data(value.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            ]
            status = SecItemUpdate(request as CFDictionary, attributes as CFDictionary)
            if status == errSecItemNotFound {
                status = SecItemAdd(request.merging(attributes) { _, new in new } as CFDictionary, nil)
            }
        } else {
            status = SecItemDelete(request as CFDictionary)
            if status == errSecItemNotFound { return }
        }
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }
}
