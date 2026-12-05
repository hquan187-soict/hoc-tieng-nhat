import HTNCore
import SwiftUI

struct MemoryAccount {
    let owner: OwnerSession
    let store: SQLiteSyncStore
    let local: SyncSession
}

struct MemoryScreen: View {
    let account: MemoryAccount?
    private let client = OwnerClient(origin: htnAPIOrigin)
    @State private var projection: MemoryProjection?
    @State private var retention = 90
    @State private var busy = false
    @State private var message = ""
    @State private var requestedConfig: (retention: Int, id: UUID)?

    var body: some View {
        NavigationStack {
            Group {
                if let account {
                    List {
                        Section("Lịch ghi nhớ") {
                            Button("Đồng bộ lịch sử") { Task { await refresh(account) } }
                            if let latest = latestReview {
                                Button("Hoàn tác lượt ôn mới nhất") {
                                    Task { await refresh(account) { try await client.undoReview(latest, using: account.owner) } }
                                }
                            }
                            Stepper("Mục tiêu ghi nhớ \(retention)%", value: $retention, in: 70...97)
                            Button("Lưu mục tiêu") {
                                Task {
                                    let id = requestedConfig?.retention == retention ? requestedConfig!.id : UUID()
                                    requestedConfig = (retention, id)
                                    await refresh(account) {
                                        try await client.saveRetention(Double(retention) / 100, id: id, using: account.owner)
                                    }
                                }
                            }
                            if busy { ProgressView("Đang xử lý…") }
                            if !message.isEmpty { Text(message) }
                        }
                        .disabled(busy)
                        Section("Lịch sử ôn") {
                            if projection?.units.isEmpty != false { Text("Chưa có lịch sử ôn.") }
                            ForEach(projection?.units ?? [], id: \.memoryUnitId) { unit in
                                NavigationLink {
                                    detail(unit)
                                } label: {
                                    VStack(alignment: .leading) {
                                        Text(unit.memoryUnitId)
                                        if let card = unit.card {
                                            Text("Đến hạn \(date(card.dueMs))").foregroundStyle(.secondary)
                                        }
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Text("Đăng nhập ở Cá nhân để đồng bộ lịch sử ôn.")
                        .foregroundStyle(.secondary)
                        .padding()
                }
            }
            .navigationTitle("Ôn tập")
            .task(id: account?.local.sessionId) {
                projection = nil
                message = ""
                if let account { try? await load(account) }
            }
        }
    }

    private var latestReview: String? {
        projection?.units.flatMap(\.history).filter { $0.applied && !$0.pending }.max {
            let left = $0.atMs ?? 0
            let right = $1.atMs ?? 0
            return left == right ? $0.eventId < $1.eventId : left < right
        }?.eventId
    }

    private func refresh(_ context: MemoryAccount, before action: (() async throws -> Void)? = nil) async {
        busy = true
        message = ""
        defer { busy = false }
        do {
            try await action?()
            try await client.synchronize(store: context.store, in: context.local, using: context.owner)
            try await load(context)
            requestedConfig = nil
        } catch {
            try? await load(context)
            message = "Chưa hoàn tất đồng bộ. Dữ liệu trên máy vẫn được giữ."
        }
    }

    private func load(_ context: MemoryAccount) async throws {
        let local = try await context.store.read(context.local)
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let value = try MemoryEngine.replay(local.journal,
            pending: local.pending.filter { $0.rejection == nil }.map(\.event), previewAtMs: now)
        if Task.isCancelled { return }
        projection = value
        retention = Int((value.config.retention * 100).rounded())
    }

    @ViewBuilder private func detail(_ unit: MemoryProjection.Unit) -> some View {
        List {
            Section("Lịch dự kiến") {
                ForEach(unit.preview.filter { MemoryEngine.primaryRatings.contains($0.rating) }, id: \.rating) { preview in
                    Text("\(label(preview.rating)) · \(date(preview.dueMs))")
                }
                DisclosureGroup("Xem bốn mức") {
                    ForEach(unit.preview, id: \.rating) { preview in
                        Text("\(label(preview.rating)) · \(date(preview.dueMs))")
                    }
                }
            }
            Section("Dấu hiệu cần luyện thêm") {
                Text("\(unit.evidence.incorrect) sai · \(unit.evidence.assisted) có gợi ý · \(unit.evidence.opportunities) lượt gọi nhớ")
                if let first = unit.evidence.confusions.first {
                    Text("So sánh với \(first.memoryUnitId) · \(first.count) lần nhầm")
                } else if unit.evidence.assisted > 0 {
                    Text("Thử nhớ lại trước khi mở gợi ý.")
                } else if unit.evidence.incorrect > 0 {
                    Text("Ôn lại bằng một câu khác.")
                }
            }
            Section("Lịch sử") {
                ForEach(unit.history, id: \.eventId) { event in
                    Text(historyLabel(event))
                }
            }
        }
        .navigationTitle(unit.memoryUnitId)
    }

    private func historyLabel(_ event: MemoryProjection.History) -> String {
        let state: String
        if event.atMs == nil { state = "Chờ xử lý lệch giờ" }
        else if event.invalidated != nil { state = "Đã vô hiệu" }
        else if event.applied { state = "Đã tính lịch" }
        else { state = "Ngoài lịch gọi nhớ" }
        return state + (event.pending ? " · Chờ đồng bộ" : "")
    }

    private func label(_ rating: Int) -> String {
        switch rating {
        case 1: "Học lại"
        case 2: "Khó"
        case 3: "Tốt"
        default: "Dễ"
        }
    }

    private func date(_ milliseconds: Int64) -> String {
        Date(timeIntervalSince1970: Double(milliseconds) / 1000).formatted(date: .abbreviated, time: .shortened)
    }
}
