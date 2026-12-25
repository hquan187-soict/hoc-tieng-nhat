import Foundation

public enum CourseValue: Codable, Equatable, Sendable {
    case known(Bool)
    case place(CoursePlace)

    private struct Place: Codable {
        let lesson: Int
        let held: Int?

        init(lesson: Int, held: Int?) {
            self.lesson = lesson
            self.held = held
        }

        // The API requires `held` even when it is empty.
        func encode(to encoder: Encoder) throws {
            var values = encoder.container(keyedBy: CodingKeys.self)
            try values.encode(lesson, forKey: .lesson)
            try values.encode(held, forKey: .held)
        }
    }

    public init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if let known = try? value.decode(Bool.self) { self = .known(known); return }
        let place = try value.decode(Place.self)
        self = .place(.init(lesson: place.lesson, held: place.held))
    }

    public func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case let .known(known): try value.encode(known)
        case let .place(place):
            guard let lesson = place.lesson else {
                throw EncodingError.invalidValue(place, .init(codingPath: encoder.codingPath, debugDescription: "A place needs a lesson"))
            }
            try value.encode(Place(lesson: lesson, held: place.held))
        }
    }
}

public struct CourseChange: Codable, Equatable, Sendable {
    public let key: String
    public let value: CourseValue
    public let at: Int64

    init(key: String, value: CourseValue, at: Int64) {
        self.key = key
        self.value = value
        self.at = at
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        key = try values.decode(String.self, forKey: .key)
        value = try values.decode(CourseValue.self, forKey: .value)
        at = try values.decode(Int64.self, forKey: .at)
        let matches = switch value {
        case .known: key.hasPrefix(CourseChoices.known)
        case .place: key == CourseChoices.place
        }
        guard matches, at >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .value, in: values, debugDescription: "Unknown course change")
        }
    }
}

public struct CoursePage: Decodable, Sendable {
    public let cursor: Int
    public let more: Bool
    public let changes: [CourseChange]
}

public struct CourseBatch: Encodable, Sendable {
    public let cursor: Int
    public let changes: [CourseChange]
}

/// The lesson being studied and the items marked as known. Merges like course-sync.ts on the web.
public struct CourseChoices: Codable, Equatable, Sendable {
    static let known = "known:"
    static let place = "place"
    /// Loses to any real choice.
    private static let oldest: Int64 = 1

    public private(set) var place = CoursePlace()
    public private(set) var known: Set<String> = []
    private var cursor = 0
    /// Time of the newest value seen for each key, whichever device made it.
    private var at: [String: Int64] = [:]
    private var pending: [String: CourseChange] = [:]

    public init() {}

    private mutating func queue(_ key: String, _ value: CourseValue, now: Int64) {
        // A clock behind the other device must not make the latest choice lose.
        let time = max(now, (at[key] ?? 0) + 1)
        at[key] = time
        pending[key] = CourseChange(key: key, value: value, at: time)
    }

    private mutating func set(_ change: CourseChange) {
        switch change.value {
        case let .place(value): place = value
        case let .known(value):
            let id = String(change.key.dropFirst(Self.known.count))
            if value { known.insert(id) } else { known.remove(id) }
        }
    }

    public mutating func choose(_ place: CoursePlace, now: Int64) {
        guard place.lesson != nil, place != self.place else { return }
        self.place = place
        queue(Self.place, .place(place), now: now)
    }

    /// Fixes the guessed lesson in place, so new items from elsewhere cannot move the learner.
    public mutating func pin(_ lesson: Int) {
        place.lesson = lesson
        // A guess is not a choice: it never replaces what another device chose.
        if at[Self.place] == nil { queue(Self.place, .place(place), now: Self.oldest) }
    }

    public mutating func mark(_ ids: [String], known value: Bool, now: Int64) {
        for id in ids where known.contains(id) != value {
            if value { known.insert(id) } else { known.remove(id) }
            queue(Self.known + id, .known(value), now: now)
        }
    }

    /// Stamps and heard clips share the "known" marks, so they reach every device without a new kind of record.
    public static func stampKey(_ n: Int) -> String { "ga-\(n)" }

    /// The day the lesson's stamp was earned.
    public func stamp(_ n: Int) -> Date? {
        let key = Self.stampKey(n)
        return known.contains(key) ? Date(timeIntervalSince1970: Double(at[Self.known + key] ?? 0) / 1000) : nil
    }

    var batch: CourseBatch {
        CourseBatch(cursor: cursor, changes: Array(pending.values.sorted { ($0.at, $0.key) < ($1.at, $1.key) }.prefix(200)))
    }

    mutating func apply(_ page: CoursePage, sent: [CourseChange]) {
        var done: Set<String> = []
        for change in sent where pending[change.key]?.at == change.at {
            pending[change.key] = nil
            done.insert(change.key)
        }
        for change in page.changes {
            // The server may have corrected the time of a choice this device just sent.
            if at[change.key] ?? 0 > change.at && !done.contains(change.key) { continue }
            at[change.key] = change.at
            pending[change.key] = nil
            set(change)
        }
        cursor = page.cursor
    }

    /// What signing out keeps: only choices the server has not seen, nil when there are none.
    var unsent: CourseChoices? {
        guard !pending.isEmpty else { return nil }
        var result = CourseChoices()
        result.pending = pending
        result.at = pending.mapValues(\.at)
        pending.values.forEach { result.set($0) }
        return result
    }
}
