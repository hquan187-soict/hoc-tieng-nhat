import HTNCore
import Network
import SwiftUI

/// The ways to open a card session.
enum StudyStart {
    /// Zero minutes means no clock. `only` is the kind of entry.
    case resume, due(minutes: Int = 0, limit: Int = 15, only: NewItems = .all), lesson(CourseLesson, NewItems), check(CourseLesson), items([String])
}

@MainActor
final class OfflineModel: ObservableObject {
    @Published private(set) var pack: KnowledgePack? { didSet { nameUnits() } }
    /// Japanese text and meaning of each memory unit in the pack.
    @Published private(set) var names: [String: (text: String, meaning: String)] = [:]
    /// Nil when the pack has no lessons.
    @Published private(set) var study: CourseStudy?
    @Published private(set) var choices = CourseChoices()
    @Published private(set) var board: ReviewBoard?
    /// Everything a lesson page and its mini test read, by id.
    @Published private(set) var sources = MiniSources()
    @Published private(set) var kanji: [Character: String] = [:]
    /// Recorded clips with a question, by id.
    @Published private(set) var clips: [String: VerifiedPlaylist.Clip] = [:]
    @Published private(set) var nothingDue = false
    @Published private(set) var quick: QuickReview?
    @Published private(set) var cardEntry: KnowledgeEntry?
    @Published private(set) var exercise: Exercise?
    @Published private(set) var reviews: StoredReviews?
    @Published private(set) var projection: MemoryProjection?
    @Published private(set) var session: SyncSession?
    @Published private(set) var owner: OwnerSession?
    @Published private(set) var online = false
    @Published private(set) var connecting = false
    @Published private(set) var syncStatus = ""
    @Published private(set) var studyStatus = ""
    @Published private(set) var lastSync: Date?
    @Published private(set) var packProgress: Double?
    @Published private(set) var downloading = false
    @Published private(set) var packStatus = ""
    @Published private(set) var content: ContentPackStore?
    @Published private(set) var audioStore: OfflineAudioStore?

    let api = OwnerClient(origin: htnAPIOrigin)
    let downloads = ContentPackClient(origin: htnAPIOrigin)
    private var storageFolder: URL?
    private var reviewStore: SQLiteSyncStore?
    private let network = NWPathMonitor()
    private var credentials = KeychainRefreshStore()
    @Published private(set) var remembered = false
    /// False until the saved content and session are read, so no screen asks for a login too early.
    @Published private(set) var ready = false
    private var started = false
    private var authenticatedSyncPending = false
    private var transfer: Task<Void, Never>?
    private var studyTurn = 0
    #if DEBUG && targetEnvironment(simulator)
    private var fixturePreviewAtMs: Int64?
    private(set) var useFixtureExam = false
    #endif

    func open() async {
        guard !started else { return }
        started = true
        var testID: UUID?
        do {
            var folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true)
            #if DEBUG && targetEnvironment(simulator)
            var sample: String?
            let arguments = ProcessInfo.processInfo.arguments
            if let index = arguments.firstIndex(of: "--htn-uitest"), arguments.indices.contains(index + 1),
               let id = UUID(uuidString: arguments[index + 1]) {
                testID = id
                credentials = KeychainRefreshStore(service: "htn.uitest." + id.uuidString)
                useFixtureExam = arguments.contains("--htn-e08-fixture")
                online = arguments.contains("--htn-uitest-loopback")
                sample = arguments.contains("--htn-course") ? "course" : nil
                if let clock = arguments.firstIndex(of: "--htn-uitest-preview-ms"), arguments.indices.contains(clock + 1) {
                    fixturePreviewAtMs = Int64(arguments[clock + 1])
                }
                folder = folder.appendingPathComponent("HTN-P08-UITest", isDirectory: true)
                    .appendingPathComponent(id.uuidString, isDirectory: true)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            }
            #endif
            let database = folder.appendingPathComponent("review-sync.sqlite")
            storageFolder = folder
            let store = try SQLiteSyncStore(url: database)
            reviewStore = store
            await selectSession(try await store.resumeLocal())
            #if DEBUG && targetEnvironment(simulator)
            if let sample, pack == nil { await installSample(sample) }
            #endif
            await reloadLocal()
            if let session, let id = UUID(uuidString: session.ownerId) {
                remembered = (try? credentials.read(id)) != nil
                ready = true
                if online && remembered { await synchronize() }
            }
        } catch { studyStatus = "Chưa mở được kho dữ liệu trên máy." }
        ready = true
        if testID == nil {
            network.pathUpdateHandler = { [weak self] path in
                let available = path.status == .satisfied
                Task { @MainActor [weak self] in
                    self?.online = available
                    if available { await self?.synchronize() }
                }
            }
            network.start(queue: DispatchQueue(label: "htn.network"))
        }
    }

    private func selectSession(_ next: SyncSession) async {
        guard let folder = storageFolder else { return }
        session = next
        reviews = nil
        projection = nil
        quick = nil
        cardEntry = nil
        exercise = nil
        pack = nil
        study = nil
        choices = CourseChoices()
        board = nil
        clips = [:]
        nothingDue = false
        packStatus = ""
        studyStatus = ""
        // Old shared downloads have no trustworthy owner. Leave them untouched.
        let catalog = folder.appendingPathComponent("active-content-\(next.ownerId).json")
        let cached = ContentPackStore(file: catalog)
        content = cached
        audioStore = OfflineAudioStore(directory: folder.appendingPathComponent("offline-audio-\(next.ownerId)", isDirectory: true))
        #if DEBUG && targetEnvironment(simulator)
        await reviewStore?.bindFixtureCatalog(catalog)
        #endif
        do {
            let saved = try await cached.active()
            if session == next { pack = saved }
        } catch { packStatus = "Không đọc được học liệu trên máy. Tải lại để tiếp tục." }
        await loadClips()
    }

    func loadClips() async {
        let store = audioStore
        let list = try? await store?.active()
        guard store === audioStore else { return }
        clips = Dictionary((list?.clips ?? []).filter { $0.lesson != nil }.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        sources.listening = clips.compactMapValues(\.lesson)
    }

    private func nameUnits() {
        names = Dictionary((pack?.entries ?? []).flatMap { entry in entry.senses.map { ($0.unitId, (entry.text, $0.meaning)) } },
                           uniquingKeysWith: { first, _ in first })
        kanji = Ruby.levels(pack?.entries ?? [])
        sources = MiniSources(entries: Dictionary((pack?.entries ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first }),
                              listening: clips.compactMapValues(\.lesson), extras: pack?.extras ?? CourseExtras())
    }

    func reloadLocal() async {
        guard let store = reviewStore, let session else { return }
        do {
            let rows = try await store.read(session)
            let currentMs = Int64(Date().timeIntervalSince1970 * 1000)
            #if DEBUG && targetEnvironment(simulator)
            let previewAtMs = fixturePreviewAtMs ?? currentMs
            #else
            let previewAtMs = currentMs
            #endif
            let value = try MemoryEngine.replay(rows.journal,
                pending: rows.pending.filter { $0.rejection == nil }.map(\.event),
                previewAtMs: previewAtMs)
            let savedPack: KnowledgePack?
            if let version = rows.quickReview?.version, rows.quickReview?.finished == false, pack?.version != version {
                savedPack = try await content?.archived(version: version)
            } else { savedPack = pack }
            // Read last: a choice made while the rest was loading must not be put back.
            let saved = try await store.course(session)
            guard self.session == session else { return }
            reviews = rows
            projection = value
            choices = saved
            quick = rows.quickReview
            if let revision = quick?.revision, let savedPack {
                let bank = revision.hasPrefix("p06-\(savedPack.version)-card:") ? savedPack.flashcards() : savedPack.exercises(includeInvalid: true)
                exercise = bank.first { $0.id == revision }
                cardEntry = savedPack.entries.first { $0.senses.contains { $0.unitId == exercise?.question.unitId } }
            } else { exercise = nil; cardEntry = nil }
            await refreshStudy()
        } catch { if self.session == session { studyStatus = "Chưa đọc được dữ liệu học trên máy." } }
    }

    func login(email: String, password: String) async {
        guard let store = reviewStore, !connecting else { return }
        connecting = true
        defer { connecting = false }
        syncStatus = "Đang đăng nhập…"
        do {
            let remote = try await api.login(email: email, password: password, store: credentials)
            let next = try await store.activate(ownerId: remote.ownerId.uuidString)
            await selectSession(next)
            lastSync = nil
            remembered = (try credentials.read(remote.ownerId)) != nil
            owner = remote
            await reloadLocal()
            await performSync(store: store, session: next, owner: remote)
        } catch { syncStatus = "Đăng nhập chưa thành công. Lượt học trên máy vẫn được giữ." }
    }

    func logout() async {
        guard let store = reviewStore, let current = session, !connecting else { return }
        connecting = true
        defer { connecting = false }
        let previous = owner
        do {
            if let id = UUID(uuidString: current.ownerId) { try credentials.write(nil, for: id) }
            remembered = false
            try await store.logout(current)
            let guest = try await store.activateGuest()
            owner = nil
            await selectSession(guest)
            lastSync = nil
            syncStatus = "Đã thoát trên máy."
            await reloadLocal()
        } catch { syncStatus = "Chưa khóa được dữ liệu trên máy."; return }
        if let previous { try? await api.logout(previous) }
    }

    func synchronize() async {
        guard let session, let reviewStore, owner != nil || remembered else { return }
        if connecting { authenticatedSyncPending = true; return }
        guard online else { syncStatus = "Chờ kết nối. Lượt học đã được lưu."; return }
        connecting = true
        if owner == nil { await restore(session) }
        if let owner { await performSync(store: reviewStore, session: session, owner: owner) }
        connecting = false
        if authenticatedSyncPending {
            authenticatedSyncPending = false
            if self.owner != nil { await synchronize() }
        }
    }

    private func restore(_ session: SyncSession) async {
        guard let id = UUID(uuidString: session.ownerId) else { return }
        do {
            owner = try await api.restore(id, store: credentials)
            remembered = owner != nil
        } catch let error as OwnerRequestError where error.status == 401 {
            remembered = false
            syncStatus = "Phiên đã hết hạn. Hãy đăng nhập lại."
        } catch {
            syncStatus = "Chưa kết nối được. Bạn vẫn có thể học ngoại tuyến."
        }
    }

    private func performSync(store: SQLiteSyncStore, session: SyncSession, owner: OwnerSession, retry: Bool = true) async {
        syncStatus = "Đang đồng bộ…"
        do {
            try await api.importGuest(store: store, in: session, using: owner)
            #if DEBUG && targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("--htn-e08-fixture"), let content {
                try await downloads.restoreMissingLoopbackFixtures(store.read(session).pending, in: content, owner: owner)
            }
            #endif
            try await api.synchronize(store: store, in: session, using: owner)
            // Lesson choices wait for the next try; a failure here says nothing about the reviews.
            try? await api.synchronizeCourse(store: store, in: session, using: owner)
            let rows = try await store.read(session)
            lastSync = Date()
            syncStatus = rows.pending.contains { $0.rejection != nil }
                ? "Có lượt máy chủ từ chối. Bản ghi vẫn được giữ." : "Đã cập nhật lịch sử."
        } catch let error as OwnerRequestError where error.status == 401 || error.status == 403 {
            self.owner = nil
            if remembered && retry && error.status == 401 {
                await restore(session)
                if let renewed = self.owner {
                    await performSync(store: store, session: session, owner: renewed, retry: false)
                }
                return
            }
            try? credentials.write(nil, for: owner.ownerId)
            remembered = false
            syncStatus = "Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến."
        } catch {
            syncStatus = "Chưa đồng bộ xong. Lượt học trên máy vẫn được giữ."
        }
        await reloadLocal()
    }

    func saveExercise(_ draft: SyncReviewEvent, choice: LocalExamChoice?, scope: SyncSession) async throws {
        guard let store = reviewStore, session == scope else { throw SyncStoreError.inactiveSession }
        if let choice {
            try await store.saveExam(draft, choice: choice, in: scope)
        } else {
            try await store.enqueue(draft, in: scope, usingCurrentScheduler: true)
        }
        await reloadLocal()
    }

    func finishStudy() async { if owner != nil { await synchronize() } }

    /// Works away from the main thread: it reads every item and every review.
    func refreshStudy() async {
        studyTurn += 1
        let turn = studyTurn
        let (pack, units, choices) = (pack, projection?.units ?? [], choices)
        let (value, due) = await Task.detached {
            (CourseStudy(pack: pack, units: units, choices: choices, now: .now, calendar: .current),
             ReviewBoard(entries: pack?.entries ?? [], units: units, now: .now, calendar: .current))
        }.value
        if turn == studyTurn { (study, board) = (value, due) }
    }

    /// Opens lesson `n`; the lesson left behind is held when it was started.
    func jump(to n: Int) async -> Bool {
        guard let study else { return false }
        let place = Course.jump(choices.place, study.lessons, study.progress, to: n)
        return await choose { $0.choose(place, now: Self.nowMs) }
    }

    func mark(_ lesson: CourseLesson, known: Bool) async -> Bool {
        await choose { $0.mark(lesson.items, known: known, now: Self.nowMs) }
    }

    func stamp(_ lesson: CourseLesson) async -> Bool {
        await choose { $0.mark([CourseChoices.stampKey(lesson.n)], known: true, now: Self.nowMs) }
    }

    func heard(_ id: String) async { _ = await choose { $0.mark([id], known: true, now: Self.nowMs) } }

    private nonisolated static var nowMs: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    private func choose(_ change: @Sendable (inout CourseChoices) -> Void) async -> Bool {
        guard let store = reviewStore, let session else { return false }
        do {
            let saved = try await store.changeCourse(in: session, change)
            guard self.session == session else { return false }
            choices = saved
            studyStatus = ""
            await refreshStudy()
        } catch { studyStatus = "Chưa lưu được. Thử lại."; return false }
        if online { Task { await synchronize() } }
        return true
    }

    /// True when a card session is ready to show.
    func start(_ kind: StudyStart) async -> Bool {
        nothingDue = false
        switch kind {
        case .resume: return quick?.finished == false
        case let .due(minutes, limit, only):
            // Packs without lessons have no other way to bring in new cards.
            let fill = pack?.lessons == nil ? UserDefaults.standard.string(forKey: "htn-study-level") ?? "N5" : nil
            let started = await start(.due(limit: limit, only: only.kind, fill: fill), minutes: minutes, only: only == .all ? nil : only)
            nothingDue = !started && pack != nil && studyStatus.isEmpty
            return started
        case let .lesson(lesson, only):
            if lesson.n != study?.lesson?.n, await !jump(to: lesson.n) { return false }
            guard let study, let pack else { return false }
            let count = study.batch(lesson, entries: pack.entries, only: only)
            let started = await start(.lesson(lesson, count), minutes: 0, lesson: lesson.n, only: only)
            if !started && studyStatus.isEmpty { studyStatus = "Bài này không còn mục mới." }
            return started
        case let .check(lesson):
            // Reviews of another lesson must not move a guessed place.
            if let study, let guess = study.lesson, !study.lessons.contains(where: { $0.n == choices.place.lesson }),
               await !choose({ $0.pin(guess.n) }) { return false }
            return await start(.check(lesson), minutes: 0, lesson: lesson.n, check: true)
        case let .items(ids):
            return await start(.items(ids), minutes: 0, picked: true)
        }
    }

    private func start(_ pick: CoursePick, minutes: Int, lesson: Int? = nil, check: Bool = false,
                       only: NewItems? = nil, picked: Bool = false) async -> Bool {
        guard let store = reviewStore, let session, let pack else { return false }
        let (units, known) = (projection?.units ?? [], choices.known)
        let cards = await Task.detached { pack.cards(pick, units: units, known: known, now: .now).prefix(30).map(\.id) }.value
        studyStatus = ""
        guard !cards.isEmpty else { return false }
        do {
            _ = try await store.startQuickReview(minutes: minutes, version: pack.version, cards: cards,
                                                 lesson: lesson, check: check, only: only, picked: picked, in: session)
            await reloadLocal()
            return quick?.finished == false
        } catch { studyStatus = "Chưa tạo được phiên. Thử tải lại học liệu."; return false }
    }

    func reveal(_ item: QuickReview) async {
        guard let store = reviewStore, let session else { return }
        do {
            quick = try await store.revealQuickReview(id: item.id, eventId: item.eventId, in: session)
            studyStatus = ""
        } catch { studyStatus = "Chưa lưu được vị trí thẻ. Thử lại." }
    }

    func rate(_ item: QuickReview, exercise: Exercise, rating: Int) async {
        guard let store = reviewStore, let session else { return }
        do {
            let next = try await store.rateQuickReview(id: item.id, eventId: item.eventId, exercise: exercise,
                                                       rating: rating, at: .now, in: session)
            studyStatus = ""
            await reloadLocal()
            if next.finished { await finishStudy() }
        } catch { studyStatus = "Chưa lưu được lượt ôn. Thẻ hiện tại vẫn được giữ." }
    }

    func tick(_ item: QuickReview) async {
        guard let store = reviewStore, let session else { return }
        do {
            let next = try await store.tickQuickReview(id: item.id, seconds: 1, at: .now, in: session)
            guard self.session == session else { return }
            if quick?.position == next.position, quick?.revealed == next.revealed { quick = next }
            if next.finished {
                await reloadLocal()
                await finishStudy()
            }
        } catch { if self.session == session { studyStatus = "Chưa lưu được thời lượng phiên." } }
    }

    /// Why the materials cannot change now: a session keeps the pack it was made from.
    var blocked: String? {
        guard pack != nil, let quick, !quick.finished else { return nil }
        return "Bạn đang làm dở một phiên, thẻ \(quick.position + 1)/\(quick.cards.count). Làm xong phiên này rồi mới đổi được học liệu."
    }

    func startDownload() {
        transfer = Task { await downloadPack(allowsCellular: UserDefaults.standard.bool(forKey: "htn-cellular-download")) }
    }

    func stopDownload() { transfer?.cancel() }

    private func downloadPack(allowsCellular: Bool) async {
        guard let content, !downloading, blocked == nil else { return }
        guard let owner else { packStatus = "Đăng nhập để tải học liệu."; return }
        downloading = true
        packProgress = nil
        packStatus = ""
        defer { downloading = false }
        do {
            #if DEBUG && targetEnvironment(simulator)
            if ProcessInfo.processInfo.arguments.contains("--htn-e08-fixture") {
                try await downloads.installLoopbackFixture(in: content, owner: owner)
                packStatus = "Đã lưu đề thử E08 riêng trên Simulator."
                return
            }
            #endif
            let data = try await downloads.download(owner: owner, allowsCellular: allowsCellular, audioStore: audioStore) { [weak self] total, expected in
                await self?.receivedPackBytes(total, expected: expected)
            }
            let installed = try await content.install(data)
            guard self.content === content else { return }
            pack = installed
            await loadClips()
            packStatus = "Đã lưu học liệu trên iPhone."
            await reloadLocal()
        } catch ContentPackError.noPack { packStatus = "Chưa có học liệu mới." }
        catch is CancellationError { packStatus = "Đã dừng tải. Học liệu trên máy vẫn dùng được." }
        catch { packStatus = "Tải chưa xong. Học liệu đang dùng vẫn được giữ." }
    }

    private func receivedPackBytes(_ total: Int, expected: Int?) {
        packProgress = expected.map { Double(total) / Double($0) }
    }

    func rollback() async {
        guard blocked == nil, let content else { return }
        do {
            let previous = try await content.rollback()
            guard self.content === content else { return }
            if let prior = previous { pack = prior; packStatus = "Đã khôi phục bản trước." }
            else { packStatus = "Chưa có bản trước." }
        } catch { packStatus = "Chưa khôi phục được. Học liệu đang dùng vẫn được giữ." }
        await reloadLocal()
    }

    #if DEBUG
    func installSample(_ name: String = "catalog") async {
        guard let content, pack == nil, let url = Bundle.main.url(forResource: name, withExtension: "json", subdirectory: "OfflineFixture") else { return }
        do {
            let installed = try await content.install(Data(contentsOf: url))
            guard self.content === content else { return }
            pack = installed
            packStatus = "Đã cài gói giả trên máy."
            await reloadLocal()
        } catch { packStatus = "Gói thử thất bại khi xác minh." }
    }
    #endif
}
