import Foundation

public struct SyncReviewEvent: Codable, Equatable, Sendable {
    public enum Outcome: String, Codable, Sendable {
        case correctIndependent = "correct_independent"
        case correctAssisted = "correct_assisted"
        case incorrect, skipped, ungradable
    }

    public let schemaVersion: Int
    public let eventId: String
    public let type: String
    public let memoryUnitId: String
    public internal(set) var deviceSequence: Int
    public let occurredAt: String
    public let schedulerConfigId: String
    public let contentVersion: Int
    public let outcome: Outcome
    public let rating: Int?
    public let hintLevel: Int?
    public let responseTimeMs: Int?
    private let nullRating: Bool

    private enum CodingKeys: String, CodingKey, CaseIterable {
        case schemaVersion, eventId, type, memoryUnitId, deviceSequence, occurredAt
        case schedulerConfigId, contentVersion, outcome, rating, hintLevel, responseTimeMs
    }

    private struct Field: CodingKey {
        let stringValue: String
        let intValue: Int? = nil
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    public init(eventId: String, memoryUnitId: String, occurredAt: String, schedulerConfigId: String,
                contentVersion: Int, outcome: Outcome, rating: Int? = nil, hintLevel: Int? = nil,
                responseTimeMs: Int? = nil) {
        self.schemaVersion = 1
        self.type = "review.completed"
        self.eventId = eventId
        self.memoryUnitId = memoryUnitId
        self.deviceSequence = 0
        self.occurredAt = occurredAt
        self.schedulerConfigId = schedulerConfigId
        self.contentVersion = contentVersion
        self.outcome = outcome
        self.rating = rating
        self.hintLevel = hintLevel
        self.responseTimeMs = responseTimeMs
        self.nullRating = false
    }

    public init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Field.self)
        let allowed = Set(CodingKeys.allCases.map(\.stringValue))
        guard fields.allKeys.allSatisfy({ allowed.contains($0.stringValue) }) else {
            throw SyncStoreError.invalidEvent
        }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion = try values.decode(Int.self, forKey: .schemaVersion)
        eventId = try values.decode(String.self, forKey: .eventId)
        type = try values.decode(String.self, forKey: .type)
        memoryUnitId = try values.decode(String.self, forKey: .memoryUnitId)
        deviceSequence = try values.decode(Int.self, forKey: .deviceSequence)
        occurredAt = try values.decode(String.self, forKey: .occurredAt)
        schedulerConfigId = try values.decode(String.self, forKey: .schedulerConfigId)
        contentVersion = try values.decode(Int.self, forKey: .contentVersion)
        outcome = try values.decode(Outcome.self, forKey: .outcome)
        rating = try values.decodeIfPresent(Int.self, forKey: .rating)
        nullRating = values.contains(.rating) && rating == nil
        hintLevel = values.contains(.hintLevel) ? try values.decode(Int.self, forKey: .hintLevel) : nil
        responseTimeMs = values.contains(.responseTimeMs) ? try values.decode(Int.self, forKey: .responseTimeMs) : nil
        guard isValid else { throw SyncStoreError.invalidEvent }
    }

    public func encode(to encoder: any Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(schemaVersion, forKey: .schemaVersion)
        try values.encode(eventId, forKey: .eventId)
        try values.encode(type, forKey: .type)
        try values.encode(memoryUnitId, forKey: .memoryUnitId)
        try values.encode(deviceSequence, forKey: .deviceSequence)
        try values.encode(occurredAt, forKey: .occurredAt)
        try values.encode(schedulerConfigId, forKey: .schedulerConfigId)
        try values.encode(contentVersion, forKey: .contentVersion)
        try values.encode(outcome, forKey: .outcome)
        if nullRating { try values.encodeNil(forKey: .rating) }
        else { try values.encodeIfPresent(rating, forKey: .rating) }
        try values.encodeIfPresent(hintLevel, forKey: .hintLevel)
        try values.encodeIfPresent(responseTimeMs, forKey: .responseTimeMs)
    }

    var isValid: Bool {
        schemaVersion == 1 && type == "review.completed" && UUID(uuidString: eventId) != nil
            && !memoryUnitId.isEmpty && (1...9_007_199_254_740_991).contains(deviceSequence)
            && UUID(uuidString: schedulerConfigId) != nil && (1...Int(Int32.max)).contains(contentVersion)
            && (rating.map { (1...4).contains($0) } ?? true)
            && (hintLevel.map { (0...Int(Int32.max)).contains($0) } ?? true)
            && (responseTimeMs.map { (0...Int(Int32.max)).contains($0) } ?? true)
            && ((try? Date.ISO8601FormatStyle().parse(occurredAt)) != nil
                || (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(occurredAt)) != nil)
    }
}

public struct SyncBatch: Codable, Sendable {
    public let deviceId: String
    public let batchId: String
    public internal(set) var events: [SyncReviewEvent]
}

public struct SyncAck: Decodable, Sendable {
    public enum Code: String, Codable, Sendable {
        case invalidEvent = "INVALID_EVENT"
        case conflict = "CONFLICT"
        case unsupportedVersion = "UNSUPPORTED_VERSION"
    }

    public struct Rejection: Decodable, Sendable {
        public let eventId: String
        public let code: Code
    }

    public let accepted: [String]
    public let duplicates: [String]
    public let rejected: [Rejection]

    func confirmed(for events: [SyncReviewEvent]) throws -> Set<String> {
        let expected = Set(events.map { $0.eventId.lowercased() })
        let successful = (accepted + duplicates).map { $0.lowercased() }
        let returned = successful + rejected.map { $0.eventId.lowercased() }
        guard expected.count == events.count, returned.count == expected.count, Set(returned) == expected else {
            throw SyncStoreError.invalidAcknowledgement
        }
        return Set(successful)
    }
}

public struct SyncJournalEntry: Codable, Equatable, Sendable {
    public struct Change: Codable, Equatable, Sendable {
        public let type: String
        public let deviceId: String?
        public let event: SyncReviewEvent?
        public let clockSkew: String?
        public let targetEventId: String?
        public let reason: String?

        var isValid: Bool {
            switch type {
            case "review.completed":
                return deviceId.flatMap(UUID.init(uuidString:)) != nil && event?.isValid == true
                    && (clockSkew == nil || clockSkew == "future") && targetEventId == nil && reason == nil
            case "review.invalidated":
                return targetEventId.flatMap(UUID.init(uuidString:)) != nil && reason?.isEmpty == false
                    && event == nil && deviceId == nil && clockSkew == nil
            default: return false
            }
        }
    }

    public let changeId: String
    public let previousCursor: String?
    public let cursor: String
    public let change: Change

    static func validChain(_ entries: [SyncJournalEntry], endingAt end: String?) -> Bool {
        var cursor: String?
        var changes = Set<UUID>()
        var positions = Set<String>()
        for entry in entries {
            guard let id = UUID(uuidString: entry.changeId), entry.change.isValid,
                  !entry.cursor.isEmpty, entry.previousCursor == cursor,
                  changes.insert(id).inserted, positions.insert(entry.cursor).inserted else { return false }
            cursor = entry.cursor
        }
        return cursor == end
    }
}

public struct SyncPullPage: Decodable, Sendable {
    public let schemaVersion: Int
    public let fromCursor: String?
    public let nextCursor: String?
    public let changes: [SyncJournalEntry]
    public let hasMore: Bool
}

public struct SyncSnapshot: Decodable, Sendable {
    public let schemaVersion: Int
    public let cursor: String?
    public let changes: [SyncJournalEntry]
}

public enum SyncStoreError: Error, Equatable, Sendable {
    case invalidAccount, inactiveSession, invalidEvent, conflictingEvent, invalidAcknowledgement
    case invalidJournal, staleResponse, batchTooLarge
    case sqlite(Int32)
}
