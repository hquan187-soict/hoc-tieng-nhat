import HTNCore
import Network
import SwiftUI

@MainActor
final class OfflineModel: ObservableObject {
    @Published private(set) var pack: KnowledgePack?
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
    private var started = false
    private var authenticatedSyncPending = false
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
            let arguments = ProcessInfo.processInfo.arguments
            if let index = arguments.firstIndex(of: "--htn-uitest"), arguments.indices.contains(index + 1),
               let id = UUID(uuidString: arguments[index + 1]) {
                testID = id
                credentials = KeychainRefreshStore(service: "htn.uitest." + id.uuidString)
                useFixtureExam = arguments.contains("--htn-e08-fixture")
                online = arguments.contains("--htn-uitest-loopback")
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
            await reloadLocal()
            if let session, let id = UUID(uuidString: session.ownerId) {
                remembered = (try? credentials.read(id)) != nil
                if online && remembered { await synchronize() }
            }
        } catch { studyStatus = "Chưa mở được kho dữ liệu trên máy." }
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
        } catch { packStatus = "Không đọc được gói trên máy. Tải lại để tiếp tục." }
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
            if let version = rows.quickReview?.version, pack?.version != version {
                savedPack = try await content?.archived(version: version)
            } else { savedPack = pack }
            guard self.session == session else { return }
            reviews = rows
            projection = value
            quick = rows.quickReview
            if let revision = quick?.revision, let savedPack {
                let bank = revision.hasPrefix("p06-\(savedPack.version)-card:") ? savedPack.flashcards() : savedPack.exercises(includeInvalid: true)
                exercise = bank.first { $0.id == revision }
                cardEntry = savedPack.entries.first { $0.senses.contains { $0.unitId == exercise?.question.unitId } }
            } else { exercise = nil; cardEntry = nil }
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
            syncStatus = "Cần đăng nhập lại để đồng bộ. Bạn vẫn có thể học từ gói đã tải."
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

    func startQuick(_ minutes: Int) async {
        guard let store = reviewStore, let session, let pack else { return }
        let level = UserDefaults.standard.string(forKey: "htn-study-level") ?? "N5"
        let units = Set(pack.entries.filter { $0.level == level }.flatMap { $0.senses.map(\.unitId) })
        var bank = pack.flashcards().filter { units.contains($0.question.unitId) }
        let due = Set(projection?.units.filter { ($0.card?.dueMs ?? .max) <= Int64(Date().timeIntervalSince1970 * 1000) }
            .map(\.memoryUnitId) ?? [])
        bank = bank.filter { due.contains($0.question.unitId) } + bank.filter { !due.contains($0.question.unitId) }
        do {
            _ = try await store.startQuickReview(minutes: minutes, version: pack.version,
                                                 cards: Array(bank.prefix(minutes * 5)).map(\.id), in: session)
            studyStatus = ""
            await reloadLocal()
        } catch { studyStatus = "Chưa tạo được phiên. Kiểm tra gói học liệu đã tải." }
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

    func downloadPack(allowsCellular: Bool) async {
        guard let content, !downloading else { return }
        guard pack == nil || quick?.finished != false else {
            packStatus = "Hoàn tất phiên đang dở trước khi đổi gói."
            return
        }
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
            packStatus = "Đã xác minh gói và lưu trên iPhone."
            await reloadLocal()
        } catch ContentPackError.noPack { packStatus = "Chưa có gói được phát hành." }
        catch is CancellationError { packStatus = "Đã dừng tải. Gói trên máy vẫn dùng được." }
        catch { packStatus = "Tải hoặc xác minh thất bại. Gói đang dùng vẫn được giữ." }
    }

    private func receivedPackBytes(_ total: Int, expected: Int?) {
        packProgress = expected.map { Double(total) / Double($0) }
        packStatus = "Đã nhận \(total / 1024) KB"
    }

    func rollback() async {
        guard quick?.finished != false, let content else {
            packStatus = "Hoàn tất phiên đang dở trước khi đổi gói."
            return
        }
        do {
            let previous = try await content.rollback()
            guard self.content === content else { return }
            if let prior = previous { pack = prior; packStatus = "Đã khôi phục bản trước." }
            else { packStatus = "Chưa có bản trước." }
        } catch { packStatus = "Chưa khôi phục được. Gói đang dùng vẫn được giữ." }
        await reloadLocal()
    }

    #if DEBUG
    func installSample() async {
        guard let content, pack == nil, let url = Bundle.main.url(forResource: "catalog", withExtension: "json", subdirectory: "OfflineFixture") else { return }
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
