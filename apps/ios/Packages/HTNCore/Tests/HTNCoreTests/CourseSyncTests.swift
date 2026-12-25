import Foundation
@testable import HTNCore
import Testing

private let accountA = "10000000-0000-4000-8000-000000000001"
private let accountB = "10000000-0000-4000-8000-000000000002"

private func page(_ changes: [CourseChange], cursor: Int = 1, more: Bool = false) -> CoursePage {
    CoursePage(cursor: cursor, more: more, changes: changes)
}

private func place(_ lesson: Int, _ held: Int? = nil, at: Int64) -> CourseChange {
    CourseChange(key: "place", value: .place(.init(lesson: lesson, held: held)), at: at)
}

private func known(_ id: String, _ value: Bool = true, at: Int64) -> CourseChange {
    CourseChange(key: "known:" + id, value: .known(value), at: at)
}

private func choices(_ edit: (inout CourseChoices) -> Void) -> CourseChoices {
    var value = CourseChoices()
    edit(&value)
    return value
}

private func withStore(_ body: (SQLiteSyncStore, URL) async throws -> Void) async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("htn-course-\(UUID())")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let file = directory.appendingPathComponent("sync.sqlite")
    try await body(SQLiteSyncStore(url: file), file)
}

// The same situations as course-sync.test.ts on the web.
@Test func recordsThePlaceAndEachMarkOnItsOwn() {
    #expect(choices { $0.choose(.init(lesson: 26, held: 14), now: 50) }.batch.changes == [place(26, 14, at: 50)])
    let marked = choices { $0.mark(["b", "a", "c"], known: true, now: 60) }
    #expect(marked.batch.changes == ["a", "b", "c"].map { known($0, at: 60) })
    #expect(marked.known == ["a", "b", "c"])
    // Marking again what is already marked is not a change.
    var again = marked
    again.mark(["a", "z"], known: false, now: 70)
    #expect(again.batch.changes == [known("b", at: 60), known("c", at: 60), known("a", false, at: 70)])
}

@Test func aGuessedLessonLosesToAnyChoice() {
    var guessed = choices { $0.pin(3) }
    #expect(guessed.place == .init(lesson: 3) && guessed.batch.changes == [place(3, at: 1)])
    guessed.apply(page([place(20, at: 2)]), sent: [])
    #expect(guessed.place == .init(lesson: 20) && guessed.batch.changes.isEmpty)
    // Once a real choice is known, a guess stays on this phone.
    guessed.pin(4)
    #expect(guessed.place == .init(lesson: 4) && guessed.batch.changes.isEmpty)
}

@Test func aSlowClockCannotMakeTheLatestChoiceLose() {
    var value = choices { $0.apply(page([place(20, 14, at: 5000)]), sent: []) }
    #expect(value.place == .init(lesson: 20, held: 14))
    value.choose(.init(lesson: 21, held: 14), now: 100)
    #expect(value.batch.changes == [place(21, 14, at: 5001)])
}

@Test func theNewerSideWinsForEachChoice() {
    var value = choices { $0.choose(.init(lesson: 14), now: 100); $0.mark(["a"], known: true, now: 100) }
    value.apply(page([place(30, at: 200), known("a", false, at: 50)], cursor: 9), sent: [])
    #expect(value.place == .init(lesson: 30) && value.known == ["a"])
    #expect(value.batch.changes == [known("a", at: 100)] && value.batch.cursor == 9)
    value.apply(page([place(20, at: 100)], cursor: 4), sent: [])
    #expect(value.place == .init(lesson: 30))
}

@Test func sentChoicesAreDoneAndLaterOnesStillWait() {
    var value = choices { $0.choose(.init(lesson: 14), now: 9_000_000) }
    // The server may correct the time of a choice from a clock that runs ahead.
    value.apply(page([place(14, at: 400)]), sent: value.batch.changes)
    #expect(value.batch.changes.isEmpty)
    value.choose(.init(lesson: 15), now: 500)
    let sent = value.batch.changes
    #expect(sent == [place(15, at: 500)])
    value.choose(.init(lesson: 16), now: 510)
    value.apply(page([place(15, at: 500)]), sent: sent)
    #expect(value.place == .init(lesson: 16) && value.batch.changes == [place(16, at: 510)])
}

@Test func courseChangesUseTheSharedJSON() throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    #expect(String(decoding: try encoder.encode(place(3, at: 5)), as: UTF8.self) == #"{"at":5,"key":"place","value":{"held":null,"lesson":3}}"#)
    #expect(String(decoding: try encoder.encode(known("a", at: 5)), as: UTF8.self) == #"{"at":5,"key":"known:a","value":true}"#)
    let good = Data(#"{"cursor":7,"more":false,"changes":[{"key":"place","value":{"lesson":3,"held":2},"at":5},{"key":"known:a","value":false,"at":6}]}"#.utf8)
    #expect(try JSONDecoder().decode(CoursePage.self, from: good).changes == [place(3, 2, at: 5), known("a", false, at: 6)])
    for bad in [#"{"key":"place","value":true,"at":5}"#, #"{"key":"known:a","value":{"lesson":3,"held":null},"at":5}"#,
                #"{"key":"place","value":{"held":null},"at":5}"#, #"{"key":"tags:a","value":true,"at":5}"#, #"{"key":"known:a","value":true,"at":"5"}"#] {
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(CourseChange.self, from: Data(bad.utf8)) }
    }
}

@Test func choicesSurviveReopeningAndStayWithTheirAccount() async throws {
    try await withStore { store, file in
        let a = try await store.activate(ownerId: accountA)
        #expect(try await store.course(a) == CourseChoices())
        try await store.changeCourse(in: a) { $0.choose(.init(lesson: 26, held: 14), now: 50); $0.mark(["x"], known: true, now: 60) }
        let reopened = try SQLiteSyncStore(url: file)
        #expect(try await reopened.course(a).place == .init(lesson: 26, held: 14))
        let b = try await reopened.activate(ownerId: accountB)
        #expect(try await reopened.course(b) == CourseChoices())
        await #expect(throws: SyncStoreError.inactiveSession) { try await reopened.course(a) }
        await #expect(throws: SyncStoreError.inactiveSession) { try await reopened.changeCourse(in: a) { $0.pin(1) } }
        let back = try await reopened.activate(ownerId: accountA)
        #expect(try await reopened.course(back).known == ["x"])
    }
}

private actor CourseServer {
    var requests: [(cursor: Int, count: Int)] = []
    var replies: [String]
    init(_ replies: [String] = []) { self.replies = replies }

    func reply(_ request: URLRequest) throws -> (Data, Int) {
        if request.url?.lastPathComponent == "pull" {
            return (Data(#"{"schemaVersion":1,"fromCursor":null,"changes":[],"nextCursor":null,"hasMore":false}"#.utf8), 200)
        }
        guard request.url?.path == "/api/v1/sync/course", request.httpMethod == "POST" else { return (Data(), 500) }
        guard !replies.isEmpty else { return (Data(#"{"code":"NOT_FOUND"}"#.utf8), 404) }
        struct Body: Decodable { let cursor: Int, changes: [CourseChange] }
        let body = try JSONDecoder().decode(Body.self, from: #require(request.httpBody))
        requests.append((body.cursor, body.changes.count))
        return (Data(replies.removeFirst().utf8), 200)
    }
}

private func client(_ server: CourseServer) -> OwnerClient {
    OwnerClient(origin: URL(string: "http://127.0.0.1:8787")!) { try await server.reply($0) }
}

@Test func signingOutKeepsOnlyWhatWasNotSent() async throws {
    try await withStore { store, _ in
        let owner = OwnerSession(ownerId: UUID(uuidString: accountA)!, accessToken: "fixture")
        let first = try await store.activate(ownerId: accountA)
        try await store.changeCourse(in: first) {
            $0.apply(page([known("old", at: 5), place(9, at: 5)], cursor: 12), sent: [])
            $0.mark(["new"], known: true, now: 60)
        }
        try await store.logout(first)
        let second = try await store.activate(ownerId: accountA)
        let kept = try await store.course(second)
        #expect(kept.known == ["new"] && kept.place == CoursePlace())
        #expect(kept.batch.cursor == 0 && kept.batch.changes == [known("new", at: 60)])

        let server = CourseServer([#"{"cursor":13,"more":false,"changes":[{"key":"known:old","value":true,"at":5},{"key":"known:new","value":true,"at":60}]}"#])
        try await client(server).synchronizeCourse(store: store, in: second, using: owner)
        #expect(await server.requests.map(\.count) == [1])
        #expect(try await store.course(second).known == ["old", "new"])
        try await store.logout(second)
        #expect(try await store.course(store.activate(ownerId: accountA)) == CourseChoices())
    }
}

@Test func sendsEverythingInBatchesAndReadsEveryPage() async throws {
    try await withStore { store, _ in
        let owner = OwnerSession(ownerId: UUID(uuidString: accountA)!, accessToken: "fixture")
        let session = try await store.activate(ownerId: accountA)
        try await store.changeCourse(in: session) { $0.mark((0..<201).map { "i\($0)" }, known: true, now: 5) }
        let server = CourseServer([
            #"{"cursor":200,"more":false,"changes":[]}"#,
            #"{"cursor":201,"more":true,"changes":[]}"#,
            #"{"cursor":202,"more":false,"changes":[{"key":"place","value":{"lesson":4,"held":null},"at":9}]}"#,
        ])
        try await client(server).synchronizeCourse(store: store, in: session, using: owner)
        #expect(await server.requests.map(\.count) == [200, 1, 0])
        #expect(await server.requests.map(\.cursor) == [0, 200, 201])
        #expect(try await store.course(session).place == .init(lesson: 4))

        let other = OwnerSession(ownerId: UUID(uuidString: accountB)!, accessToken: "fixture")
        await #expect(throws: SyncStoreError.invalidAccount) { try await client(server).synchronizeCourse(store: store, in: session, using: other) }
    }
}

@Test func aServerWithoutTheRouteLeavesChoicesWaitingAndReviewsWorking() async throws {
    try await withStore { store, _ in
        let owner = OwnerSession(ownerId: UUID(uuidString: accountA)!, accessToken: "fixture")
        let session = try await store.activate(ownerId: accountA)
        try await store.changeCourse(in: session) { $0.choose(.init(lesson: 14), now: 50) }
        let client = client(CourseServer())
        await #expect(throws: OwnerRequestError(status: 404, code: "NOT_FOUND")) {
            try await client.synchronizeCourse(store: store, in: session, using: owner)
        }
        #expect(try await store.course(session).batch.changes == [place(14, at: 50)])
        try await client.synchronize(store: store, in: session, using: owner)
    }
}
