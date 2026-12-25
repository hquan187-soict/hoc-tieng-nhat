import Foundation
@testable import HTNCore
import Testing

private func asset(_ name: String) throws -> URL {
    var folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    while folder.path != "/" {
        let path = folder.appendingPathComponent("apps/ios/HTN/OfflineFixture/" + name)
        if FileManager.default.fileExists(atPath: path.path) { return path }
        folder.deleteLastPathComponent()
    }
    throw CocoaError(.fileNoSuchFile)
}

private func scratch() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    return url
}

@Test func quickReviewsCommitExactlyOnceAndResumeTwentyQueuedEvents() async throws {
    let directory = try scratch()
    defer { try? FileManager.default.removeItem(at: directory) }
    let path = directory.appendingPathComponent("reviews.sqlite")
    let packStore = ContentPackStore(file: directory.appendingPathComponent("content.json"))
    let pack = try await packStore.install(Data(contentsOf: asset("catalog.json")))
    let exercises = pack.exercises().filter { $0.question.mode == .recall }
    var store = try SQLiteSyncStore(url: path)
    let session = try await store.activate(ownerId: "81000000-0000-4000-8000-000000000002")
    let timestamp = Date(timeIntervalSince1970: 1_780_000_000)
    for _ in 0..<20 {
        let exercise = try #require(exercises.first)
        let previous = try await store.startQuickReview(minutes: 1, version: pack.version, cards: [exercise.id], in: session)
        _ = try await store.revealQuickReview(id: previous.id, eventId: previous.eventId, in: session)
        let resumed = try SQLiteSyncStore(url: path)
        #expect(try await resumed.resumeLocal() == session)
        #expect(try await resumed.read(session).quickReview?.revealed == true)
        _ = try await resumed.tickQuickReview(id: previous.id, seconds: 80, at: timestamp, in: session)
        let result = try await resumed.rateQuickReview(id: previous.id, eventId: previous.eventId, exercise: exercise,
                                                        rating: 3, at: timestamp, in: session)
        #expect(result.position == 1)
        #expect(result.activeSeconds == 5)
        #expect(result.finished)
        await #expect(throws: SyncStoreError.staleResponse) {
            try await resumed.rateQuickReview(id: previous.id, eventId: previous.eventId, exercise: exercise,
                                               rating: 3, at: timestamp, in: session)
        }
        store = resumed
    }
    let rows = try await store.read(session)
    #expect(rows.pending.count == 20)
    #expect(Set(rows.pending.map(\.event.eventId)).count == 20)
    #expect(rows.lastQuickCompletion == timestamp)
    #expect(try await store.batch(session)?.events.count == 20)
    let transport = OfflineSyncFixture()
    let client = OwnerClient(origin: URL(string: "http://127.0.0.1:8787")!) { try await transport.reply($0) }
    let ownerId = try #require(UUID(uuidString: session.ownerId))
    let expired = OwnerSession(ownerId: ownerId, accessToken: "synthetic-expired")
    await #expect(throws: OwnerRequestError.self) { try await client.synchronize(store: store, in: session, using: expired) }
    let reauthorized = try await store.activate(ownerId: session.ownerId)
    let owner = OwnerSession(ownerId: ownerId, accessToken: "synthetic-new-session")
    // The fixture commits the first authorized batch but drops its acknowledgement.
    await #expect(throws: OwnerRequestError.self) { try await client.synchronize(store: store, in: reauthorized, using: owner) }
    #expect(try await store.read(reauthorized).pending.count == 20)
    try await client.synchronize(store: store, in: reauthorized, using: owner)
    #expect(try await store.read(reauthorized).pending.isEmpty)
    #expect(await transport.received.count == 20)

    let exported = try #require(await packStore.exportActive())
    let reopenedPack = try await ContentPackStore(file: directory.appendingPathComponent("exported.json")).install(exported)
    #expect(reopenedPack.version == pack.version)
}

private actor OfflineSyncFixture {
    var received = Set<String>()

    func reply(_ request: URLRequest) throws -> (Data, Int) {
        guard request.value(forHTTPHeaderField: "Authorization") != "Bearer synthetic-expired" else {
            return (Data(#"{"code":"AUTH_REQUIRED"}"#.utf8), 401)
        }
        if request.url?.lastPathComponent == "pull" {
            return (Data(#"{"schemaVersion":1,"fromCursor":null,"changes":[],"nextCursor":null,"hasMore":false}"#.utf8), 200)
        }
        let body = try #require(request.httpBody)
        let batch = try JSONDecoder().decode(SyncBatch.self, from: body)
        var accepted: [String] = []
        var duplicates: [String] = []
        for event in batch.events {
            if received.insert(event.eventId).inserted { accepted.append(event.eventId) }
            else { duplicates.append(event.eventId) }
        }
        if !accepted.isEmpty { return (Data(), 503) }
        return (try JSONSerialization.data(withJSONObject: [
            "accepted": accepted, "duplicates": duplicates, "rejected": [],
        ]), 200)
    }
}

@Test func reminderCapQuietHoursAndDestinationParsing() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(identifier: "America/New_York"))
    for (month, day) in [(3, 8), (11, 1)] {
        let date = try #require(calendar.date(from: DateComponents(year: 2026, month: month, day: day)))
        let planned = ReminderPlan.schedule(now: date, calendar: calendar)
        #expect(planned.count == 28)
        #expect(!planned.contains(where: { $0.kind == .knowledge }))
        #expect(planned.filter { calendar.isDate($0.time, inSameDayAs: date) }.count == 4)
        let quiet = ReminderPlan.schedule(now: date, calendar: calendar, knowledge: true,
                                          completedToday: true, quietStart: 21 * 60, quietEnd: 9 * 60)
        #expect(!quiet.contains(where: { calendar.isDate($0.time, inSameDayAs: date) }))
        #expect(quiet.allSatisfy { (9..<21).contains(calendar.component(.hour, from: $0.time)) })
        #expect(ReminderPlan.schedule(now: date, calendar: calendar, completedToday: true)
            .filter { calendar.isDate($0.time, inSameDayAs: date) }.map(\.kind) == [.bedtime])
    }
    #expect(OfflineDestination.parse(URL(string: "htn://knowledge/offline-starter")!) == .starter)
    #expect(OfflineDestination.parse(URL(string: "htn://review/bedtime")!) == .bedtime)
    #expect(OfflineDestination.parse(URL(string: "htn://review/bedtime?preview=1")!) == nil)
    #expect(OfflineDestination.parse(URL(string: "https://knowledge/offline-starter")!) == nil)
}

@Test func audioRejectsBadBytesAndKeepsVerifiedPlaylist() async throws {
    let directory = try scratch()
    defer { try? FileManager.default.removeItem(at: directory) }
    let manifest = try Data(contentsOf: asset("audio.json"))
    let first = try Data(contentsOf: asset("sample-ja.wav"))
    let second = try Data(contentsOf: asset("sample-vi.wav"))
    let store = OfflineAudioStore(directory: directory)
    await #expect(throws: ContentPackError.invalidPack) {
        try await store.install(manifest) { track in track.language == "ja-JP" ? first : Data(repeating: 0, count: second.count) }
    }
    #expect(try await store.active() == nil)
    let correct = try await store.install(manifest) { track in
        if track.language == "ja-JP" { throw CocoaError(.fileNoSuchFile) }
        return second
    }
    #expect(correct.clips.map(\.language) == ["ja-JP", "vi-VN"])
    #expect(try await store.clip(correct.clips[0]) == first)
    let broken = Data(String(decoding: manifest, as: UTF8.self).replacingOccurrences(
        of: correct.clips[0].sha256, with: String(repeating: "0", count: 64)).utf8)
    await #expect(throws: ContentPackError.invalidPack) { try await store.install(broken) { _ in first } }
    #expect(try await store.active()?.clips[0].sha256 == correct.clips[0].sha256)
}

@Test func timedAudioStopsAndRouteLossRequiresExplicitResume() {
    let now = Date(timeIntervalSince1970: 0)
    var timer = PlaybackTimer()
    timer.start(minutes: 4, now: now)
    #expect(timer.deadline == nil)
    timer.start(minutes: 5, now: now)
    timer.park(wasPlaying: true)
    let first = timer.resume(at: now.addingTimeInterval(299), systemAllows: true)
    let repeated = timer.resume(at: now.addingTimeInterval(299), systemAllows: true)
    #expect(first)
    #expect(!repeated)
    timer.park(wasPlaying: true)
    timer.park(wasPlaying: false)
    let afterRouteLoss = timer.resume(at: now.addingTimeInterval(299), systemAllows: true)
    #expect(!afterRouteLoss)
    timer.park(wasPlaying: true)
    let expired = timer.resume(at: now.addingTimeInterval(300), systemAllows: true)
    #expect(!expired)
    timer.start(minutes: 60, now: now)
    #expect(timer.deadline == now.addingTimeInterval(3600))
}

@Test func listeningFixtureBindsTranscriptsToVerifiedAudioAndChecksVariants() throws {
    let root = try asset("P11")
    let fixture = try ListeningFixture(root: root)
    #expect(fixture.tracks.map(\.level) == ["N5", "N5", "N4", "N3"])
    for track in fixture.tracks {
        let audio = try fixture.audio(for: track.id)
        #expect(audio.prefix(4) == Data("RIFF".utf8))
        #expect(track.matches(track.japanese))
        #expect(track.answers.allSatisfy(track.matches))
        #expect(!track.matches("別の文です"))
    }

    let temp = try scratch()
    defer { try? FileManager.default.removeItem(at: temp) }
    for name in ["listening.json", "audio.json"] {
        try FileManager.default.copyItem(at: root.appendingPathComponent(name), to: temp.appendingPathComponent(name))
    }
    let track = try #require(fixture.tracks.first)
    var broken = try fixture.audio(for: track.id)
    broken[broken.count - 1] ^= 1
    try broken.write(to: temp.appendingPathComponent(track.id + ".wav"))
    let invalid = try ListeningFixture(root: temp)
    #expect(throws: ContentPackError.invalidPack) { try invalid.audio(for: track.id) }
}

@Test func cardSwipeDirections() {
    #expect(QuickReview.swipeRating(x: -80, y: 20) == 1)
    #expect(QuickReview.swipeRating(x: 10, y: 80) == 2)
    #expect(QuickReview.swipeRating(x: 80, y: 0) == 3)
    #expect(QuickReview.swipeRating(x: 0, y: -80) == 4)
    #expect(QuickReview.swipeRating(x: 60, y: 60) == nil)
}

@Test func listeningSentenceBoundariesAndLegacyLesson() throws {
    let lesson = ListeningLesson(id: "sample", level: "N5", content: "猫。犬。", question: "何？",
                                 answer: "猫", explanation: "A", choices: ["猫", "犬"], segments: [
                                    .init(text: "猫。", start: 0, end: 1.5, ruby: nil),
                                    .init(text: "犬。", start: 1.5, end: 3, ruby: nil)
                                 ])
    #expect(lesson.valid)
    #expect(lesson.sentence(at: 1.49)?.text == "猫。")
    #expect(lesson.sentence(at: 1.5)?.text == "犬。")
    #expect(lesson.sentence(at: 3) == nil)
    var old = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(lesson)) as? [String: Any])
    old.removeValue(forKey: "segments")
    let legacy = try JSONDecoder().decode(ListeningLesson.self, from: JSONSerialization.data(withJSONObject: old))
    #expect(legacy.valid && legacy.sentence(at: 0) == nil)
}

@Test func lessonSessionsHaveNoClockAndMakeWayForEachOther() async throws {
    let directory = try scratch()
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = try SQLiteSyncStore(url: directory.appendingPathComponent("reviews.sqlite"))
    let session = try await store.activate(ownerId: "81000000-0000-4000-8000-000000000003")
    let now = Date(timeIntervalSince1970: 1_780_000_000)
    let pack = KnowledgePack(schemaVersion: 2, version: 1, entries: ["a", "b"].map { courseEntry($0) }, invalidQuestionRevisions: nil)
    let cards = pack.flashcards()
    let ids = cards.map(\.id)

    let lesson = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, in: session)
    #expect(lesson.lesson == 3 && lesson.check != true)
    for _ in 0..<200 { _ = try await store.tickQuickReview(id: lesson.id, seconds: 5, at: now, in: session) }
    let ticked = try #require(await store.read(session).quickReview)
    #expect(!ticked.finished && ticked.activeSeconds == 1000)
    _ = try await store.revealQuickReview(id: lesson.id, eventId: ticked.eventId, in: session)
    let rated = try await store.rateQuickReview(id: lesson.id, eventId: ticked.eventId, exercise: cards[0], rating: 3, at: now, in: session)
    #expect(rated.position == 1 && !rated.finished)
    // The same session is picked up where it stopped.
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, in: session) == rated)

    // A row of the Today ticket opens its own kind of cards, not the session left behind.
    let words = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, only: .words, in: session)
    #expect(words.id != lesson.id)
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, only: .words, in: session) == words)
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, only: .grammar, in: session).id != words.id)

    // Another session replaces it; what was rated stays queued.
    let check = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 3, check: true, in: session)
    #expect(check.id != lesson.id && check.check == true && check.position == 0)
    let next = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, lesson: 4, in: session)
    #expect(next.id != check.id && next.lesson == 4)
    let timed = try await store.startQuickReview(minutes: 5, version: 1, cards: ids, in: session)
    #expect(timed.id != next.id && timed.lesson == nil)
    #expect(try await store.startQuickReview(minutes: 3, version: 1, cards: ids, in: session).id != timed.id)
    #expect(try await store.read(session).pending.count == 1)

    let last = try await store.startQuickReview(minutes: 0, version: 1, cards: [ids[1]], lesson: 5, in: session)
    _ = try await store.revealQuickReview(id: last.id, eventId: last.eventId, in: session)
    #expect(try await store.rateQuickReview(id: last.id, eventId: last.eventId, exercise: cards[1], rating: 1, at: now, in: session).finished)

    // Due cards without a clock are picked up again, but never in place of cards picked one by one.
    let due = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, in: session)
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: ids, in: session) == due)
    let kanji = try await store.startQuickReview(minutes: 0, version: 1, cards: ids, only: .kanji, in: session)
    #expect(kanji.id != due.id)
    let picked = try await store.startQuickReview(minutes: 0, version: 1, cards: [ids[0]], picked: true, in: session)
    #expect(picked.cards == [ids[0]] && picked.picked == true)
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: [ids[1]], picked: true, in: session).cards == [ids[1]])
    #expect(try await store.startQuickReview(minutes: 0, version: 1, cards: ids, in: session).cards == ids)
}

@Test func sessionsSavedByAnOlderVersionStillOpen() throws {
    let saved = Data(#"{"id":"81000000-0000-4000-8000-000000000004","minutes":3,"version":2,"cards":["a"],"position":0,"activeSeconds":7,"revealed":false,"eventId":"81000000-0000-4000-8000-000000000005","finished":false}"#.utf8)
    let quick = try JSONDecoder().decode(QuickReview.self, from: saved)
    #expect(quick.lesson == nil && quick.check == nil && quick.activeSeconds == 7)
}
