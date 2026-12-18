import HTNCore
import SwiftUI

struct ReviewSurface: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        RoundedRectangle(cornerRadius: 22)
            .fill(scheme == .dark ? Color(rgb: 0x222723) : .white)
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(.secondary.opacity(0.25)))
            .shadow(color: .black.opacity(0.13), radius: 6, y: 5)
    }
}

struct QuickReviewScreen: View {
    @ObservedObject var model: OfflineModel
    let home: () -> Void
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @State private var streak = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                if let quick = model.quick {
                    let ratings = quick.ratings ?? []
                    VStack(spacing: 14) {
                        if quick.finished {
                            let remembered = ratings.filter { $0 > 1 }.count
                            Text("Hoàn thành!").font(.largeTitle.bold())
                            Text("\(quick.position) lượt đã lưu trên iPhone.")
                            Text("Nhớ \(Int((100 * Double(remembered) / Double(max(1, ratings.count))).rounded()))%")
                            Text("🔥 \(streak) ngày").font(.title.bold()).contentTransition(.numericText())
                                .onAppear { withAnimation { streak = DailyProgress(model.projection).streak } }
                            Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ.")
                            Button("Ôn tiếp") { Task { await model.startQuick(quick.minutes) } }.buttonStyle(ActionStyle())
                            Button("Về Hôm nay") { dismiss(); home() }
                        } else if let exercise = model.exercise, let entry = model.cardEntry {
                            HStack {
                                Text("Thẻ \(quick.position + 1) / \(quick.cards.count)")
                                Spacer()
                                Text("⚡ \(ratings.reversed().prefix { $0 > 1 }.count) combo")
                            }.font(.headline)
                            ProgressView(value: Double(quick.position), total: Double(quick.cards.count))
                            ReviewCard(model: model, quick: quick, exercise: exercise, entry: entry)
                                .id(quick.eventId)
                            Text("\(quick.activeSeconds) / \(quick.minutes * 60) giây").font(.caption).foregroundStyle(.secondary)
                        } else { Text("Chưa có đúng bản học liệu cho thẻ này. Phiên dở vẫn được giữ.") }
                        if !model.studyStatus.isEmpty { Text(model.studyStatus) }
                    }.padding()
                }
            }.studySurface()
            .overlay { if model.quick?.finished == true { Celebration(message: nil) } }
            .navigationTitle("Ôn nhanh").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Để sau") { dismiss() } }
            }
            .task(id: phase == .active ? model.quick?.id : nil) {
                guard phase == .active, let quick = model.quick else { return }
                while !Task.isCancelled, model.quick?.finished == false, model.quick?.id == quick.id {
                    do { try await Task.sleep(for: .seconds(1)) } catch { return }
                    if phase == .active && !Task.isCancelled && model.exercise != nil { await model.tick(quick) }
                }
            }
        }
    }
}

private struct ReviewCard: View {
    @ObservedObject var model: OfflineModel
    let quick: QuickReview
    let exercise: Exercise
    let entry: KnowledgeEntry
    @Environment(\.accessibilityReduceMotion) private var reduce
    @AppStorage("htn-swipe") private var swipe = false
    @StateObject private var audio = LessonAudio()
    @State private var drag = CGSize.zero
    @State private var saving = false
    @State private var feedback = 0
    @State private var angle = 0.0
    @State private var preview: [MemoryProjection.Preview] = []
    @State private var now = Date()
    private let labels = ["", "Quên", "Khó", "Được", "Dễ"]
    private let colors: [Color] = [.clear, .red, .orange, .green, .blue]
    private var example: String {
        entry.kind == "grammar" && entry.formation.hasSuffix("。") ? entry.formation : "「\(entry.text)」はどういう意味ですか。"
    }
    private var direction: Int { QuickReview.swipeRating(x: drag.width, y: drag.height) ?? 0 }

    var body: some View {
        VStack(spacing: 16) {
            VStack(spacing: 12) {
                HStack {
                    Text(entry.level).bold().padding(8).background(.tint.opacity(0.12), in: Capsule())
                    Spacer()
                    Text(direction > 0 ? labels[direction] : entry.kind == "grammar" ? "Ngữ pháp" : entry.kind == "kanji" ? "Kanji" : "Từ vựng").bold()
                    Spacer()
                    Button {
                        let text = quick.revealed ? (entry.readings.first ?? entry.text) + "。" + example : entry.text
                        Task { await audio.pronounce(text, store: model.audioStore) }
                    } label: { Image(systemName: "speaker.wave.2.fill").frame(width: 44, height: 44) }
                    .accessibilityLabel("Nghe tiếng Nhật")
                }
                if quick.revealed {
                    Spacer()
                    if !entry.readings.isEmpty { Text(entry.readings.joined(separator: " · ")).foregroundStyle(.tint) }
                    Text(entry.text).font(.system(size: 42, weight: .bold))
                    Text(entry.senses.first { $0.unitId == exercise.question.unitId }?.meaning ?? exercise.question.explanation)
                        .font(.title3.bold())
                    Spacer()
                    VStack(spacing: 6) {
                        Text(example).font(.headline)
                        if example.hasPrefix("「") { Text("“\(entry.text)” nghĩa là gì?").foregroundStyle(.secondary) }
                    }.padding().frame(maxWidth: .infinity).background(.tint.opacity(0.08), in: RoundedRectangle(cornerRadius: 16))
                } else {
                    VStack {
                        Spacer()
                        Text(entry.text).font(.system(size: entry.kind == "kanji" ? 94 : 68, weight: .bold)).minimumScaleFactor(0.45)
                        Spacer()
                        Button("Lật thẻ", action: reveal).buttonStyle(ActionStyle())
                    }.frame(maxWidth: .infinity).contentShape(Rectangle()).onTapGesture(perform: reveal)
                }
            }.multilineTextAlignment(.center).padding(20)
                .frame(maxWidth: .infinity, minHeight: 446)
                .background(ReviewSurface())
                .animation(reduce ? .easeOut(duration: 0.2) : nil, value: quick.revealed)
                .overlay(RoundedRectangle(cornerRadius: 22).fill(colors[feedback > 0 ? feedback : direction].opacity(0.22)).allowsHitTesting(false))
                .rotation3DEffect(.degrees(angle), axis: (0, 1, 0))
                .rotationEffect(.degrees(reduce ? 0 : drag.width / 14))
                .offset(reduce ? .zero : drag)
                .gesture(gesture, including: swipe && quick.revealed ? .all : .subviews)
            if quick.revealed {
                if swipe { Text("← Quên · ↓ Khó · → Được · ↑ Dễ").font(.subheadline.bold()) }
                else {
                    HStack(spacing: 6) {
                        ForEach(1...4, id: \.self) { i in
                            Button { rate(i) } label: {
                                VStack {
                                    Text(labels[i]).bold()
                                    Text(interval(i)).font(.caption).minimumScaleFactor(0.7)
                                }.frame(maxWidth: .infinity, minHeight: 56)
                                    .background(colors[i].opacity(0.16), in: RoundedRectangle(cornerRadius: 15))
                            }.buttonStyle(.plain).accessibilityLabel(labels[i]).accessibilityValue(interval(i))
                        }
                    }
                }
            }
            if !audio.status.isEmpty { Text(audio.status).font(.caption) }
        }.disabled(saving).onDisappear { audio.stop() }
        .onAppear {
            preview = model.projection?.units.first { $0.memoryUnitId == exercise.question.unitId }?.preview
                ?? (try? MemoryEngine.firstPreview(config: model.projection?.config, now: now)) ?? []
        }
    }

    private func interval(_ rating: Int) -> String {
        guard let due = preview.first(where: { $0.rating == rating })?.dueMs else { return "—" }
        let minutes = max(1, Int(((Double(due) / 1000 - now.timeIntervalSince1970 + 1) / 60).rounded()))
        if minutes < 60 { return "\(minutes) phút" }
        if minutes < 1440 { return "\(Int((Double(minutes) / 60).rounded())) giờ" }
        return "\(Int((Double(minutes) / 1440).rounded())) ngày"
    }

    private func reveal() {
        guard !saving, !quick.revealed else { return }
        saving = true
        audio.stop()
        Task {
            if !reduce {
                withAnimation(.easeIn(duration: 0.2)) { angle = 90 }
                try? await Task.sleep(for: .milliseconds(200))
            }
            await model.reveal(quick)
            angle = reduce ? 0 : -90
            saving = false
            withAnimation(.snappy(duration: 0.25, extraBounce: 0.12)) { angle = 0 }
        }
    }

    private var gesture: some Gesture {
        DragGesture().onChanged { value in
            if !saving { drag = value.translation }
        }.onEnded { value in
            guard !saving else { return }
            if let rating = QuickReview.swipeRating(x: value.translation.width, y: value.translation.height) { rate(rating) }
            else { withAnimation(.snappy) { drag = .zero } }
        }
    }

    private func rate(_ rating: Int) {
        guard !saving else { return }
        saving = true
        audio.stop()
        feedback = rating == 1 ? 1 : 3
        UINotificationFeedbackGenerator().notificationOccurred(rating == 1 ? .error : .success)
        Task {
            if rating == 1 && !reduce {
                let origin = drag.width
                for offset in [-8.0, 8, -6, 0] {
                    withAnimation(.linear(duration: 0.04)) { drag.width = origin + offset }
                    try? await Task.sleep(for: .milliseconds(40))
                }
            }
            if swipe && !reduce {
                withAnimation(.easeIn(duration: 0.18)) { drag = CGSize(width: drag.width * 15, height: drag.height * 15) }
            }
            try? await Task.sleep(for: .milliseconds(190))
            await model.rate(quick, exercise: exercise, rating: rating)
            feedback = 0
            drag = .zero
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
        return pack.entries.contains { $0.level == level && !$0.senses.isEmpty }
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
