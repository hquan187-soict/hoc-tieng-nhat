import Foundation
import SQLite3

public struct SyncSession: Codable, Equatable, Sendable {
    public let ownerId: String
    public let sessionId: UUID
}

public struct PendingReview: Codable, Equatable, Sendable {
    public let event: SyncReviewEvent
    public internal(set) var rejection: SyncAck.Code?
}

public struct StoredReviews: Codable, Sendable {
    public let deviceId: String
    public internal(set) var pending: [PendingReview] = []
    public internal(set) var cursor: String?
    public internal(set) var journal: [SyncJournalEntry] = []
    // Absent on databases written before local exam history.
    public internal(set) var examChoices: [String: LocalExamChoice]?
    var nextSequence = 1
    public internal(set) var quickReview: QuickReview?
    public internal(set) var lastQuickCompletion: Date?

    public var invalidatedExerciseRevisions: Set<String> {
        let targets = Set(journal.compactMap { entry in
            entry.change.type == "review.invalidated" && entry.change.reason == "content_error"
                ? entry.change.targetEventId?.lowercased() : nil
        })
        return Set(journal.compactMap { entry in
            guard let event = entry.change.event, targets.contains(event.eventId.lowercased()) else { return nil }
            return event.questionRevisionId
        })
    }
}

public actor SQLiteSyncStore {
    private let database: ReviewDatabase
    private let sessionKey = "current-session"
    private let guest = "guest"

    #if DEBUG
    private var fixtureStore: E08FixtureStore?

    public func bindFixtureCatalog(_ file: URL) {
        fixtureStore = E08FixtureStore(file: file.appendingPathExtension("e08"))
    }

    public init(url: URL, fixtureCatalog: URL) throws {
        self.database = try ReviewDatabase(url: url)
        fixtureStore = E08FixtureStore(file: fixtureCatalog.appendingPathExtension("e08"))
    }
    #endif

    public init(url: URL) throws {
        self.database = try ReviewDatabase(url: url)
    }

    public func activate(ownerId: String) throws -> SyncSession {
        guard UUID(uuidString: ownerId) != nil else { throw SyncStoreError.invalidAccount }
        return try start(ownerId)
    }

    public func activateGuest() throws -> SyncSession {
        try start(guest)
    }

    public func resumeLocal() throws -> SyncSession {
        if let session = try database.read(SyncSession.self, key: sessionKey),
           try database.read(StoredReviews.self, key: accountKey(session)) != nil {
            return session
        }
        return try activateGuest()
    }

    private func start(_ ownerId: String) throws -> SyncSession {
        let session = SyncSession(ownerId: ownerId.lowercased(), sessionId: UUID())
        return try database.transaction {
            let key = accountKey(session)
            if try database.read(StoredReviews.self, key: key) == nil {
                try database.write(StoredReviews(deviceId: UUID().uuidString.lowercased()), key: key)
            }
            try database.write(session, key: sessionKey)
            return session
        }
    }

    public func logout(_ session: SyncSession) throws {
        try database.transaction {
            if try database.read(SyncSession.self, key: sessionKey) == session {
                var account = try current(session)
                if let unsent = try database.read(CourseChoices.self, key: courseKey(session))?.unsent {
                    try database.write(unsent, key: courseKey(session))
                } else {
                    try database.delete(key: courseKey(session))
                }
                if account.pending.isEmpty && account.quickReview == nil {
                    try database.delete(key: accountKey(session))
                } else {
                    account.cursor = nil
                    account.journal = []
                    let pendingIDs = Set(account.pending.map { $0.event.eventId.lowercased() })
                    account.examChoices = account.examChoices?.filter { pendingIDs.contains($0.key) }
                    try database.write(account, key: accountKey(session))
                }
                try database.delete(key: sessionKey)
            }
        }
    }

    public func read(_ session: SyncSession) throws -> StoredReviews {
        try database.transaction { try current(session) }
    }

    public func course(_ session: SyncSession) throws -> CourseChoices {
        try database.transaction {
            _ = try current(session)
            return try database.read(CourseChoices.self, key: courseKey(session)) ?? CourseChoices()
        }
    }

    @discardableResult
    public func changeCourse(in session: SyncSession, _ change: @Sendable (inout CourseChoices) -> Void) throws -> CourseChoices {
        try database.transaction {
            _ = try current(session)
            let saved = try database.read(CourseChoices.self, key: courseKey(session)) ?? CourseChoices()
            var choices = saved
            change(&choices)
            if choices != saved { try database.write(choices, key: courseKey(session)) }
            return choices
        }
    }

    @discardableResult
    public func enqueue(_ draft: SyncReviewEvent, in session: SyncSession, usingCurrentScheduler: Bool = false) throws -> SyncReviewEvent {
        try update(session) { account in
            try append(draft, into: &account, usingCurrentScheduler: usingCurrentScheduler)
        }
    }

    public func saveExam(_ draft: SyncReviewEvent, choice: LocalExamChoice, in session: SyncSession) throws {
        try update(session) { account in
            guard choice.matches(draft) else { throw SyncStoreError.invalidEvent }
            let id = choice.eventID
            if let previous = account.examChoices?[id] {
                guard previous == choice else { throw SyncStoreError.conflictingEvent }
                return
            }
            guard !account.pending.contains(where: { $0.event.eventId.lowercased() == id }),
                  !account.journal.contains(where: { $0.change.event?.eventId.lowercased() == id })
            else { throw SyncStoreError.conflictingEvent }
            // Recognition counts even unrated events. A skip belongs only to local history.
            if choice.outcome != .skipped {
                _ = try append(draft, into: &account, usingCurrentScheduler: true)
            }
            if account.examChoices == nil { account.examChoices = [:] }
            account.examChoices?[id] = choice
        }
    }

    private func append(_ draft: SyncReviewEvent, into account: inout StoredReviews,
                        usingCurrentScheduler: Bool) throws -> SyncReviewEvent {
        let prior = account.pending.first { $0.event.eventId.lowercased() == draft.eventId.lowercased() }
        var event = draft
        event.deviceSequence = prior?.event.deviceSequence ?? account.nextSequence
        if usingCurrentScheduler {
            event.schedulerConfigId = prior?.event.schedulerConfigId ?? account.journal.last {
                $0.change.type == "scheduler.configured"
            }?.change.configId ?? MemoryEngine.defaultConfigId
        }
        guard event.isValid else { throw SyncStoreError.invalidEvent }
        if let prior {
            guard prior.event == event else { throw SyncStoreError.conflictingEvent }
            return prior.event
        }
        account.nextSequence += 1
        account.pending.append(PendingReview(event: event))
        return event
    }

    /// Zero minutes means no clock: the session ends with its last card.
    public func startQuickReview(minutes: Int, version: Int, cards: [String], lesson: Int? = nil, check: Bool = false,
                                 only: NewItems? = nil, picked: Bool = false,
                                 in session: SyncSession) throws -> QuickReview {
        guard [0, 1, 3, 5].contains(minutes), version > 0, !cards.isEmpty,
              cards.count <= 30, Set(cards).count == cards.count else { throw SyncStoreError.invalidEvent }
        return try update(session) { account in
            if !picked, let previous = account.quickReview, !previous.finished, previous.picked != true, previous.minutes == minutes,
               previous.lesson == lesson, (previous.check ?? false) == check, previous.only == only { return previous }
            let quick = QuickReview(minutes: minutes, version: version, cards: cards, lesson: lesson, check: check ? true : nil, only: only,
                                    picked: picked ? true : nil)
            account.quickReview = quick
            return quick
        }
    }

    public func revealQuickReview(id: UUID, eventId: UUID, in session: SyncSession) throws -> QuickReview {
        try update(session) { account in
            guard var quick = account.quickReview, quick.id == id, quick.eventId == eventId,
                  quick.revision != nil else { throw SyncStoreError.staleResponse }
            quick.revealed = true
            account.quickReview = quick
            return quick
        }
    }

    public func tickQuickReview(id: UUID, seconds: Int, at date: Date, in session: SyncSession) throws -> QuickReview {
        try update(session) { account in
            guard var quick = account.quickReview, quick.id == id else { throw SyncStoreError.staleResponse }
            guard !quick.finished else { return quick }
            let limit = quick.minutes == 0 ? Int.max : quick.minutes * 60
            quick.activeSeconds = min(quick.activeSeconds + max(0, min(seconds, 5)), limit)
            if quick.activeSeconds == limit {
                quick.finished = true
                if quick.position > 0 { account.lastQuickCompletion = date }
            }
            account.quickReview = quick
            return quick
        }
    }

    public func rateQuickReview(id: UUID, eventId: UUID, exercise: Exercise, rating: Int,
                                at date: Date, in session: SyncSession) throws -> QuickReview {
        try update(session) { account in
            guard var quick = account.quickReview, quick.id == id,
                  quick.eventId == eventId, quick.revision == exercise.id, quick.revealed,
                  quick.version == exercise.version, exercise.question.mode == .recall,
                  (1...4).contains(rating) else { throw SyncStoreError.staleResponse }
            let event = SyncReviewEvent(eventId: eventId.uuidString.lowercased(), memoryUnitId: exercise.question.unitId,
                occurredAt: date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
                schedulerConfigId: MemoryEngine.defaultConfigId, contentVersion: exercise.version,
                outcome: rating == 1 ? .incorrect : .correctIndependent, rating: rating,
                mode: .recall, questionRevisionId: exercise.question.id.hasPrefix("card:") ? nil : exercise.id)
            _ = try append(event, into: &account, usingCurrentScheduler: true)
            quick.ratings = (quick.ratings ?? []) + [rating]
            quick.position += 1
            quick.eventId = UUID()
            quick.revealed = false
            quick.finished = quick.position == quick.cards.count
            account.quickReview = quick
            if quick.finished { account.lastQuickCompletion = date }
            return quick
        }
    }

    public func batch(_ session: SyncSession) throws -> SyncBatch? {
        guard session.ownerId != guest else { throw SyncStoreError.invalidAccount }
        return try makeBatch(read(session))
    }

    private func makeBatch(_ account: StoredReviews) throws -> SyncBatch? {
        var batch = SyncBatch(deviceId: account.deviceId, batchId: UUID().uuidString.lowercased(), events: [])
        let encoder = JSONEncoder()
        for pending in account.pending where pending.rejection == nil {
            #if DEBUG
            if let fixtureStore, pending.event.questionRevisionId?.hasPrefix("e08-") == true {
                guard try fixtureStore.binding(for: pending.event) != nil else { throw ContentPackError.noPack }
            }
            #endif
            batch.events.append(pending.event)
            if try encoder.encode(batch).count > 65_536 {
                batch.events.removeLast()
                guard !batch.events.isEmpty else { throw SyncStoreError.batchTooLarge }
                break
            }
            if batch.events.count == 20 { break }
        }
        return batch.events.isEmpty ? nil : batch
    }

    public func acknowledge(_ ack: SyncAck, for batch: SyncBatch, in session: SyncSession) throws {
        try recordAck(ack, for: batch, in: session, key: accountKey(session))
    }

    public func guestBatch(for session: SyncSession) throws -> SyncBatch? {
        guard UUID(uuidString: session.ownerId) != nil else { throw SyncStoreError.invalidAccount }
        let key = "guest-import/" + session.ownerId
        let guestKey = "account/" + guest
        let account: StoredReviews? = try database.transaction {
            _ = try current(session)
            if let claimed = try database.read(StoredReviews.self, key: key), !claimed.pending.isEmpty {
                return claimed
            }
            if let claimed = try database.read(StoredReviews.self, key: guestKey), !claimed.pending.isEmpty {
                var transfer = claimed
                transfer.examChoices = nil
                transfer.quickReview = nil
                transfer.lastQuickCompletion = nil
                try database.write(transfer, key: key)
                if claimed.quickReview != nil {
                    var saved = claimed
                    saved.pending = []
                    saved.examChoices = saved.examChoices?.filter { $0.value.outcome == .skipped }
                    try database.write(saved, key: guestKey)
                } else {
                    try database.delete(key: guestKey)
                }
                return transfer
            }
            try database.delete(key: key)
            return nil
        }
        guard let account else { return nil }
        guard let batch = try makeBatch(account) else { throw SyncStoreError.invalidAcknowledgement }
        return batch
    }

    public func acknowledgeGuest(_ ack: SyncAck, for batch: SyncBatch, in session: SyncSession) throws {
        guard UUID(uuidString: session.ownerId) != nil else { throw SyncStoreError.invalidAccount }
        try recordAck(ack, for: batch, in: session, key: "guest-import/" + session.ownerId)
    }

    private func recordAck(_ ack: SyncAck, for batch: SyncBatch, in session: SyncSession, key: String) throws {
        let confirmed = try ack.confirmed(for: batch.events)
        let sent = Dictionary(uniqueKeysWithValues: batch.events.map { ($0.eventId.lowercased(), $0) })
        let rejected = Dictionary(uniqueKeysWithValues: ack.rejected.map { ($0.eventId.lowercased(), $0.code) })
        try update(session, key: key) { account in
            guard account.deviceId == batch.deviceId else { throw SyncStoreError.invalidAcknowledgement }
            account.pending = account.pending.compactMap { pending in
                let id = pending.event.eventId.lowercased()
                guard sent[id] == pending.event else { return pending }
                return confirmed.contains(id) ? nil : PendingReview(event: pending.event, rejection: rejected[id])
            }
        }
    }

    public func apply(_ page: SyncPullPage, in session: SyncSession) throws {
        try update(session) { account in
            guard page.fromCursor == account.cursor else { throw SyncStoreError.staleResponse }
            let combined = account.journal + page.changes
            guard page.schemaVersion == 1, !page.hasMore || !page.changes.isEmpty,
                  SyncJournalEntry.validChain(combined, endingAt: page.nextCursor) else {
                throw SyncStoreError.invalidJournal
            }
            account.journal = combined
            account.cursor = page.nextCursor
        }
    }

    public func install(_ snapshot: SyncSnapshot, from cursor: String?, in session: SyncSession) throws {
        try update(session) { account in
            guard cursor == account.cursor else { throw SyncStoreError.staleResponse }
            guard snapshot.schemaVersion == 1, SyncJournalEntry.validChain(snapshot.changes, endingAt: snapshot.cursor),
                  snapshot.changes.count >= account.journal.count,
                  zip(account.journal, snapshot.changes).allSatisfy({ old, new in
                      old.changeId == new.changeId && old.change == new.change
                  }) else { throw SyncStoreError.invalidJournal }
            account.journal = snapshot.changes
            account.cursor = snapshot.cursor
        }
    }

    private func accountKey(_ session: SyncSession) -> String {
        "account/" + session.ownerId
    }

    /// Apart from the account, which is rewritten every second during a card session.
    private func courseKey(_ session: SyncSession) -> String {
        "course/" + session.ownerId
    }

    private func current(_ session: SyncSession) throws -> StoredReviews {
        guard try database.read(SyncSession.self, key: sessionKey) == session,
              let account = try database.read(StoredReviews.self, key: accountKey(session)) else {
            throw SyncStoreError.inactiveSession
        }
        return account
    }

    private func update<T>(_ session: SyncSession, key: String? = nil, _ operation: (inout StoredReviews) throws -> T) throws -> T {
        try database.transaction {
            let target = key ?? accountKey(session)
            guard try database.read(SyncSession.self, key: sessionKey) == session,
                  var account = try database.read(StoredReviews.self, key: target) else {
                throw SyncStoreError.inactiveSession
            }
            let result = try operation(&account)
            try database.write(account, key: target)
            return result
        }
    }
}

// The connection never escapes the actor. SQLite serializes transactions across connections.
private final class ReviewDatabase: @unchecked Sendable {
    private let connection: OpaquePointer
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(url: URL) throws {
        var connection: OpaquePointer?
        let rc = sqlite3_open_v2(url.path, &connection, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nil)
        guard rc == SQLITE_OK, let connection else {
            if let connection { sqlite3_close(connection) }
            throw SyncStoreError.sqlite(rc)
        }
        self.connection = connection
        sqlite3_busy_timeout(connection, 5_000)
        try execute("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value BLOB NOT NULL)")
    }

    deinit { sqlite3_close(connection) }

    func transaction<T>(_ action: () throws -> T) throws -> T {
        try execute("BEGIN IMMEDIATE")
        do {
            let result = try action()
            try execute("COMMIT")
            return result
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    func read<T: Decodable>(_ type: T.Type, key: String) throws -> T? {
        let statement = try prepare("SELECT value FROM sync_state WHERE key = ?")
        defer { sqlite3_finalize(statement) }
        try require(sqlite3_bind_text(statement, 1, key, -1, transient), equals: SQLITE_OK)
        let result = sqlite3_step(statement)
        if result == SQLITE_DONE { return nil }
        try require(result, equals: SQLITE_ROW)
        guard let bytes = sqlite3_column_blob(statement, 0) else { throw SyncStoreError.sqlite(SQLITE_CORRUPT) }
        let data = Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, 0)))
        return try JSONDecoder().decode(T.self, from: data)
    }

    func write<T: Encodable>(_ value: T, key: String) throws {
        let data = try JSONEncoder().encode(value)
        let statement = try prepare("INSERT INTO sync_state(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        defer { sqlite3_finalize(statement) }
        try require(sqlite3_bind_text(statement, 1, key, -1, transient), equals: SQLITE_OK)
        try data.withUnsafeBytes {
            try require(sqlite3_bind_blob64(statement, 2, $0.baseAddress, UInt64($0.count), transient), equals: SQLITE_OK)
        }
        try require(sqlite3_step(statement), equals: SQLITE_DONE)
    }

    func delete(key: String) throws {
        let statement = try prepare("DELETE FROM sync_state WHERE key = ?")
        defer { sqlite3_finalize(statement) }
        try require(sqlite3_bind_text(statement, 1, key, -1, transient), equals: SQLITE_OK)
        try require(sqlite3_step(statement), equals: SQLITE_DONE)
    }

    private func execute(_ sql: String) throws {
        try require(sqlite3_exec(connection, sql, nil, nil, nil), equals: SQLITE_OK)
    }

    private func prepare(_ sql: String) throws -> OpaquePointer {
        var statement: OpaquePointer?
        try require(sqlite3_prepare_v2(connection, sql, -1, &statement, nil), equals: SQLITE_OK)
        guard let statement else { throw SyncStoreError.sqlite(SQLITE_ERROR) }
        return statement
    }

    private func require(_ actual: Int32, equals expected: Int32) throws {
        guard actual == expected else { throw SyncStoreError.sqlite(actual) }
    }
}
