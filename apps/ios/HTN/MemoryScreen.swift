import HTNCore
import SwiftUI

struct MemoryScreen: View {
    @ObservedObject var model: OfflineModel
    @ObservedObject var player: OfflinePlayer
    let open: (StudyStart) -> Void
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        NavigationStack {
            PaperList {
                QuickReviewChoices(model: model, open: open)
                Section {
                    NavigationLink("Luyện thêm") { PracticeScreen(model: model, player: player) }
                    NavigationLink("Tra cứu") { LookupScreen(pack: model.pack) }
                }
                if let owner = model.owner, let latest = latestReview {
                    Section {
                        Button("Hoàn tác lượt ôn mới nhất") {
                            Task { await undo(latest, using: owner) }
                        }.disabled(busy || !model.online || model.connecting)
                        if !message.isEmpty { Text(message) }
                    }
                }
                let attention = (model.projection?.units ?? []).filter { $0.evidence.rehabilitation != nil }
                if !attention.isEmpty {
                    Section("Cần chú ý") {
                        ForEach(attention, id: \.memoryUnitId) { unit in
                            NavigationLink { detail(unit) } label: {
                                VStack(alignment: .leading) { name(unit.memoryUnitId); Text(advice(unit.evidence)).foregroundStyle(Paper.muted) }
                            }
                        }
                    }
                }
                Section("Lịch sử ôn") {
                    if model.projection?.units.isEmpty != false { Text("Chưa có lịch sử ôn.") }
                    ForEach(model.projection?.units ?? [], id: \.memoryUnitId) { unit in
                        NavigationLink {
                            detail(unit)
                        } label: {
                            VStack(alignment: .leading) {
                                name(unit.memoryUnitId)
                                if let card = unit.card { Text("Đến hạn \(date(card.dueMs))").foregroundStyle(Paper.muted) }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Ôn tập")
        }
    }

    private var latestReview: String? {
        model.projection?.units.flatMap(\.history).filter { $0.applied && !$0.pending }.max {
            let left = $0.atMs ?? 0
            let right = $1.atMs ?? 0
            return left == right ? $0.eventId < $1.eventId : left < right
        }?.eventId
    }

    private func undo(_ eventId: String, using owner: OwnerSession) async {
        busy = true
        message = ""
        defer { busy = false }
        do { try await model.api.undoReview(eventId, using: owner); await model.synchronize() }
        catch { message = "Chưa cập nhật được. Lượt học trên máy vẫn được giữ." }
    }

    @ViewBuilder private func detail(_ unit: MemoryProjection.Unit) -> some View {
        PaperList {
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
                    let other = model.names[first.memoryUnitId]
                    Text("So sánh với \(other.map { "\($0.text) (\($0.meaning))" } ?? first.memoryUnitId) · \(first.count) lần nhầm")
                } else if unit.evidence.rehabilitation != nil { Text(advice(unit.evidence)) }
            }
            Section("Lịch sử") {
                ForEach(unit.history, id: \.eventId) { event in
                    Text(historyLabel(event))
                }
            }
        }
        .navigationTitle(model.names[unit.memoryUnitId]?.text ?? unit.memoryUnitId)
    }

    /// The unit's id is shown only when the pack no longer has the item.
    @ViewBuilder private func name(_ id: String) -> some View {
        if let item = model.names[id] {
            Text(item.text).font(.headline)
            Text(item.meaning)
        } else { Text(id) }
    }

    private func advice(_ evidence: MemoryProjection.Evidence) -> String {
        switch evidence.rehabilitation {
        case "compare": "So sánh hai mục đã nhầm."
        case "unaided_recall": "Thử nhớ lại trước khi mở gợi ý."
        default: "Ôn lại bằng một câu khác."
        }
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
        case 1: "Quên"
        case 2: "Khó"
        case 3: "Được"
        default: "Dễ"
        }
    }

    private func date(_ milliseconds: Int64) -> String {
        Date(timeIntervalSince1970: Double(milliseconds) / 1000).formatted(date: .abbreviated, time: .shortened)
    }
}
