import HTNCore
import SwiftUI

struct ReviewSurface: View {
    var body: some View { Color.clear.paperCard() }
}

struct StreakText: View {
    let days: Int
    var body: some View {
        HStack(spacing: 6) { ArtIcon("flame"); Text("\(days) ngày").contentTransition(.numericText()) }
            .accessibilityElement(children: .ignore).accessibilityLabel("Chuỗi \(days) ngày")
    }
}

struct ComboText: View {
    let count: Int
    var body: some View {
        HStack(spacing: 4) { ArtIcon("bolt", size: 18); Text("\(count) liền") }
            .accessibilityElement(children: .ignore).accessibilityLabel("Nhớ \(count) thẻ liền")
    }
}

struct QuickReviewScreen: View {
    @ObservedObject var model: OfflineModel
    let home: () -> Void
    let open: (StudyStart) -> Void
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @State private var streak = 0
    @State private var marked: Int?

    private var title: String {
        guard let quick = model.quick, let lesson = quick.lesson else { return "Ôn nhanh" }
        return (quick.check == true ? "Kiểm tra nhanh bài " : "Bài ") + "\(lesson)"
    }

    @ViewBuilder private func finish(_ quick: QuickReview, _ ratings: [Int]) -> some View {
        let remembered = ratings.count { $0 > 1 }
        let lesson = model.study?.lessons.first { $0.n == quick.lesson }
        let known = lesson?.items.allSatisfy { model.study?.progress.learned.contains($0) == true } ?? true
        CatView().frame(height: 90)
        Text("Hoàn thành!").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
        Text("\(quick.position) lượt đã lưu trên iPhone.")
        StreakText(days: streak).font(.title.bold())
            .onAppear { withAnimation { streak = DailyProgress(model.projection).streak } }
        Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ.")
        if quick.check != true {
            Text("Nhớ \(Int((100 * Double(remembered) / Double(max(1, ratings.count))).rounded()))%")
        } else if let marked {
            Text("Đã đánh dấu bài \(marked) là đã biết.").font(.headline)
        } else if let lesson, !known, remembered * 5 >= ratings.count * 4 {
            Text("Bạn nhớ \(remembered)/\(ratings.count). Đánh dấu cả bài \(lesson.n) là đã biết?").font(.headline)
            Button("Đánh dấu đã biết") { Task { if await model.mark(lesson, known: true) { marked = lesson.n } } }.buttonStyle(ActionStyle())
            Button("Để tôi học bài này") { open(.lesson(lesson, .all)) }.buttonStyle(PlainStyle())
        } else { Text("Bạn nhớ \(remembered)/\(ratings.count).").font(.headline) }
        if quick.check != true || known || marked != nil || remembered * 5 < ratings.count * 4 {
            let due = model.study.map { $0.days.today.review.total + $0.days.today.again > $0.days.today.review.done } ?? true
            if let next = known ? model.study?.lesson : lesson {
                Button("Học tiếp bài \(next.n)") { open(.lesson(next, .all)) }.buttonStyle(ActionStyle())
            }
            if quick.lesson == nil && due {
                let again = Button("Ôn tiếp") { open(.due(minutes: quick.minutes)) }
                if model.study?.lesson == nil { again.buttonStyle(ActionStyle()) } else { again.buttonStyle(PlainStyle()) }
            }
        }
        Button("Về Sân ga") { dismiss(); home() }.buttonStyle(PlainStyle())
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                if let quick = model.quick {
                    let ratings = quick.ratings ?? []
                    VStack(spacing: 14) {
                        if quick.finished {
                            finish(quick, ratings)
                        } else if let exercise = model.exercise, let entry = model.cardEntry {
                            HStack {
                                Text("Thẻ \(quick.position + 1) / \(quick.cards.count)")
                                Spacer()
                                let combo = ratings.reversed().prefix { $0 > 1 }.count
                                if combo > 1 { ComboText(count: combo) }
                            }.font(.headline)
                            ProgressView(value: Double(quick.position), total: Double(quick.cards.count)).tint(Paper.route("N5").fill)
                            ReviewCard(model: model, quick: quick, exercise: exercise, entry: entry)
                                .id(quick.eventId)
                            if quick.minutes > 0 {
                                Text("\(quick.activeSeconds) / \(quick.minutes * 60) giây").font(.caption).foregroundStyle(Paper.muted)
                            }
                        } else { Text("Chưa có đúng bản học liệu cho thẻ này. Phiên dở vẫn được giữ.") }
                        if !model.studyStatus.isEmpty { Text(model.studyStatus) }
                    }.multilineTextAlignment(.center).padding().frame(maxWidth: .infinity)
                }
            }.foregroundStyle(Paper.text).studySurface()
            .overlay { if model.quick?.finished == true { Celebration(message: nil) } }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Để sau") { dismiss() } }
            }
            .onChange(of: model.quick?.id) { _, _ in marked = nil }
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
    private let colors = [Color.clear, Color(rgb: 0xD8402F), Color(rgb: 0xEE7A22), Color(rgb: 0x6AA417), Color(rgb: 0x35A0D3)]
    private var example: String {
        entry.kind == "grammar" && entry.formation.hasSuffix("。") ? entry.formation : "「\(entry.text)」はどういう意味ですか。"
    }
    private var direction: Int { QuickReview.swipeRating(x: drag.width, y: drag.height) ?? 0 }

    var body: some View {
        VStack(spacing: 16) {
            VStack(spacing: 12) {
                HStack {
                    LineTag(level: entry.level)
                    Spacer()
                    Text(direction > 0 ? labels[direction] : entry.kind == "grammar" ? "Ngữ pháp" : entry.kind == "kanji" ? "Kanji" : "Từ vựng").bold()
                    Spacer()
                    Button {
                        let text = quick.revealed ? (entry.readings.first ?? entry.text) + "。" + example : entry.text
                        Task { await audio.pronounce(text, store: model.audioStore) }
                    } label: { ArtIcon("speaker").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel("Nghe tiếng Nhật")
                }.dynamicTypeSize(...DynamicTypeSize.accessibility1) // Larger labels are cut in this row.
                if quick.revealed {
                    Spacer()
                    if !entry.readings.isEmpty { Text(entry.readings.joined(separator: " · ")).foregroundStyle(.tint) }
                    Text(entry.text).font(.system(size: 42, weight: .bold))
                    Text(entry.senses.first { $0.unitId == exercise.question.unitId }?.meaning ?? exercise.question.explanation)
                        .font(.title3.bold())
                    Spacer()
                    VStack(spacing: 6) {
                        Text(example).font(.headline)
                        if example.hasPrefix("「") { Text("“\(entry.text)” nghĩa là gì?").foregroundStyle(Paper.muted) }
                    }.padding().frame(maxWidth: .infinity).background(Paper.canvas, in: RoundedRectangle(cornerRadius: 12))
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
                .overlay(RoundedRectangle(cornerRadius: 14).fill(colors[feedback > 0 ? feedback : direction].opacity(0.22)).allowsHitTesting(false))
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
                                }.padding(.bottom, 6).frame(maxWidth: .infinity, minHeight: 60)
                                    .background(alignment: .bottom) { colors[i].frame(height: 7) }
                                    .background(Paper.surface).clipShape(RoundedRectangle(cornerRadius: 14))
                                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Paper.line, lineWidth: 2))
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
    let open: (StudyStart) -> Void
    @AppStorage("htn-study-level") private var level = "N5"

    private var hasCards: Bool {
        guard let pack = model.pack else { return false }
        return pack.lessons != nil || pack.entries.contains { $0.level == level && !$0.senses.isEmpty }
    }

    var body: some View {
        Section("Ôn nhanh") {
            if let quick = model.quick, !quick.finished {
                Button("Tiếp tục phiên") { open(.resume) }
                Text("Thẻ \(quick.position + 1) / \(quick.cards.count) · \(quick.activeSeconds) giây đã học")
                    .foregroundStyle(Paper.muted)
            } else if hasCards {
                ForEach([1, 3, 5], id: \.self) { minutes in Button("\(minutes) phút") { open(.due(minutes: minutes)) } }
                if model.nothingDue {
                    Text("Hết thẻ đến hạn.")
                    if let lesson = model.study?.lesson { Button("Học bài \(lesson.n)") { open(.lesson(lesson, .all)) } }
                }
            } else {
                Text(model.pack == nil ? "Tải học liệu ở tab Tôi để bắt đầu ôn."
                     : "Chưa có thẻ ở cấp độ \(level).")
            }
            if !model.studyStatus.isEmpty { Text(model.studyStatus).foregroundStyle(Paper.muted) }
        }
    }
}

struct OfflineStarter: View {
    var body: some View {
        PaperList {
            Section("Câu hỏi mẫu") {
                JapaneseText([JapaneseSegment("架空猫", reading: "かくうねこ")], furigana: true)
                Text("架空猫 nghĩa là gì?")
                DisclosureGroup("Xem nghĩa") { Text("Mèo tưởng tượng.") }
            }
        }.navigationTitle("Kiến thức")
    }
}
