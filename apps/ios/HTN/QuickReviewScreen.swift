import HTNCore
import SwiftUI

struct QuickReviewScreen: View {
    @ObservedObject var model: OfflineModel
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false

    var body: some View {
        NavigationStack {
            List {
                if let quick = model.quick {
                    Section {
                        LabeledContent("Thời gian học", value: "\(quick.activeSeconds) / \(quick.minutes * 60) giây")
                        ProgressView(value: Double(quick.activeSeconds), total: Double(quick.minutes * 60))
                    }
                    if quick.finished {
                        Section("Kết quả") {
                            Text("🔥 \(DailyProgress(model.projection).streak) ngày").bold()
                            Text("\(quick.position) lượt đã lưu trên iPhone.")
                            Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ.")
                            Button("Kết thúc") { dismiss() }
                        }
                    } else if let exercise = model.exercise {
                        Section("Thẻ \(quick.position + 1) / \(quick.cards.count)") {
                            Text(exercise.prompt)
                            if quick.revealed {
                                Text(exercise.question.answers.joined(separator: " / ")).font(.title3)
                                Text(exercise.question.explanation).foregroundStyle(.secondary)
                                ForEach([(1, "Ôn lại"), (3, "Nhớ")], id: \.0) { rating, label in
                                    Button(label) { rate(quick, exercise, rating) }.disabled(saving)
                                }
                                DisclosureGroup("Mức khác") {
                                    Button("Khó") { rate(quick, exercise, 2) }.disabled(saving)
                                    Button("Dễ") { rate(quick, exercise, 4) }.disabled(saving)
                                }
                            } else {
                                Button("Lật thẻ") { Task { await model.reveal(quick) } }
                            }
                        }
                    } else {
                        Text("Chưa có đúng bản học liệu cho thẻ này. Phiên dở vẫn được giữ.")
                    }
                }
                if !model.studyStatus.isEmpty { Text(model.studyStatus).foregroundStyle(.secondary) }
            }.studySurface()
            .overlay { if model.quick?.finished == true { Celebration(message: nil) } }
            .navigationTitle("Ôn nhanh")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Để sau") { dismiss() } }
            }
            .task(id: phase == .active && model.quick?.finished == false && model.exercise != nil) {
                guard phase == .active, model.exercise != nil, let quick = model.quick, !quick.finished else { return }
                while !Task.isCancelled, model.quick?.finished == false, model.quick?.id == quick.id {
                    do { try await Task.sleep(for: .seconds(1)) } catch { return }
                    if phase == .active && !Task.isCancelled { await model.tick(quick) }
                }
            }
        }
    }

    private func rate(_ quick: QuickReview, _ exercise: Exercise, _ rating: Int) {
        guard !saving else { return }
        saving = true
        Task {
            await model.rate(quick, exercise: exercise, rating: rating)
            saving = false
        }
    }
}

struct QuickReviewChoices: View {
    @ObservedObject var model: OfflineModel
    let open: (Int?) -> Void
    @AppStorage("htn-study-level") private var level = "N5"

    private var hasCards: Bool {
        guard let pack = model.pack else { return false }
        let units = Set(pack.entries.filter { $0.level == level }.flatMap { $0.senses.map(\.unitId) })
        return pack.exercises().contains {
            units.contains($0.question.unitId) && $0.question.mode == .recall && $0.question.audio == nil
        }
    }

    var body: some View {
        Section("Ôn nhanh") {
            if let quick = model.quick, !quick.finished {
                Button("Tiếp tục phiên") { open(nil) }
                Text("Thẻ \(quick.position + 1) / \(quick.cards.count) · \(quick.activeSeconds) giây đã học")
                    .foregroundStyle(.secondary)
            } else if hasCards {
                ForEach([1, 3, 5], id: \.self) { minutes in Button("\(minutes) phút") { open(minutes) } }
            } else {
                Text(model.pack == nil ? "Tải gói ở tab Học để bắt đầu ôn."
                     : "Chưa có thẻ ở cấp độ \(level).")
            }
            if !model.studyStatus.isEmpty { Text(model.studyStatus).foregroundStyle(.secondary) }
        }
    }
}

struct OfflineStarter: View {
    var body: some View {
        List {
            Section("Câu hỏi mẫu") {
                JapaneseText([JapaneseSegment("架空猫", reading: "かくうねこ")], furigana: true)
                Text("架空猫 nghĩa là gì?")
                DisclosureGroup("Xem nghĩa") { Text("Mèo tưởng tượng.") }
            }
        }.studySurface().navigationTitle("Kiến thức")
    }
}
