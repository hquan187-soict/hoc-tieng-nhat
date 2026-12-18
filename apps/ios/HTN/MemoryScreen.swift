import HTNCore
import SwiftUI

struct MemoryScreen: View {
    @ObservedObject var model: OfflineModel
    let open: (Int?) -> Void
    @State private var retention = 90
    @State private var busy = false
    @State private var message = ""
    @State private var requestedConfig: (retention: Int, id: UUID)?

    var body: some View {
        NavigationStack {
            List {
                QuickReviewChoices(model: model, open: open)
                if let owner = model.owner {
                    Section("Lịch ghi nhớ") {
                        if let latest = latestReview {
                            Button("Hoàn tác lượt ôn mới nhất") {
                                Task { await change { try await model.api.undoReview(latest, using: owner) } }
                            }
                        }
                        Stepper("Mục tiêu ghi nhớ \(retention)%", value: $retention, in: 70...97)
                        Button("Lưu mục tiêu") {
                            Task {
                                let id = requestedConfig?.retention == retention ? requestedConfig!.id : UUID()
                                requestedConfig = (retention, id)
                                await change { try await model.api.saveRetention(Double(retention) / 100, id: id, using: owner) }
                            }
                        }
                        if !message.isEmpty { Text(message) }
                    }.disabled(busy || !model.online || model.connecting)
                }
                Section("Lịch sử ôn") {
                    if model.projection?.units.isEmpty != false { Text("Chưa có lịch sử ôn.") }
                    ForEach(model.projection?.units ?? [], id: \.memoryUnitId) { unit in
                        NavigationLink {
                            detail(unit)
                        } label: {
                            VStack(alignment: .leading) {
                                Text(unit.memoryUnitId)
                                if let card = unit.card { Text("Đến hạn \(date(card.dueMs))").foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }.studySurface()
            .navigationTitle("Ôn tập")
            .onChange(of: model.projection?.config.retention, initial: true) { _, value in
                retention = Int(((value ?? 0.9) * 100).rounded())
            }
        }
    }

    private var latestReview: String? {
        model.projection?.units.flatMap(\.history).filter { $0.applied && !$0.pending }.max {
            let left = $0.atMs ?? 0
            let right = $1.atMs ?? 0
            return left == right ? $0.eventId < $1.eventId : left < right
        }?.eventId
    }

    private func change(_ action: () async throws -> Void) async {
        busy = true
        message = ""
        defer { busy = false }
        do { try await action(); await model.synchronize(); requestedConfig = nil }
        catch { message = "Chưa cập nhật được. Lượt học trên máy vẫn được giữ." }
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
        }.studySurface()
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
