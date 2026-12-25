import HTNCore
import SwiftUI

/// What to do when there is no lesson to show, shared by the station and the roadmap.
struct NextStep {
    var title: String
    var detail: String?
    var label: String?
    var act: () -> Void = {}

    @MainActor
    init(_ model: OfflineModel, go: @escaping (LearningTabs.Tab) -> Void) {
        let signedIn = model.owner != nil || model.remembered
        guard model.ready || model.study != nil else {
            title = "Đang mở…"
            return
        }
        if model.study != nil {
            title = "Bạn đã đi hết ba tuyến"
            (label, act) = ("Ôn tập", { go(.review) })
            return
        }
        if model.pack != nil {
            title = "Học liệu trên máy chưa chia bài"
            detail = "Thẻ cũ vẫn ôn được."
        } else {
            title = signedIn ? "Chưa có bài trên máy" : "Đăng nhập để tải bài học"
        }
        if model.downloading {
            title = model.packProgress.map { "Đang tải, \(Int(min(1, $0) * 100))%" } ?? "Đang tải"
            (label, act) = ("Dừng", { model.stopDownload() })
        } else if !signedIn && model.pack == nil {
            (label, act) = ("Đăng nhập", { go(.me) })
        } else if !model.online {
            detail = [detail, "Kết nối mạng để tải."].compactMap { $0 }.joined(separator: " ")
            if model.pack != nil { (label, act) = ("Ôn tập", { go(.review) }) }
        } else if !signedIn {
            (label, act) = ("Đăng nhập", { go(.me) })
        } else if let blocked = model.blocked {
            // ResumeStrip, right below, has the button.
            detail = blocked
        } else {
            (label, act) = (model.pack == nil ? "Tải học liệu" : "Tải bản mới", { model.startDownload() })
            if !model.packStatus.isEmpty { detail = model.packStatus }
        }
    }
}

struct HomeScreen: View {
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    let go: (LearningTabs.Tab) -> Void
    let line: (String) -> Void
    @State private var day: Int? = 1

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    VStack(spacing: 12) {
                        scene
                        HeldStrip(model: model)
                        ResumeStrip(model: model, open: open)
                        if !model.studyStatus.isEmpty { Text(model.studyStatus).foregroundStyle(Paper.muted) }
                    }.padding(.horizontal, 16)
                    if let study = model.study {
                        tickets(study)
                        lines(study).padding(.horizontal, 16)
                    }
                }.padding(.vertical, 8)
            }
            .foregroundStyle(Paper.text).studySurface()
            // Without a navigation bar the page would scroll under the clock.
            .overlay(alignment: .top) { Color.clear.frame(height: 0).background(Paper.canvas, ignoresSafeAreaEdges: .top) }
            .navigationTitle("Sân ga").toolbar(.hidden, for: .navigationBar)
        }
    }

    // MARK: The station

    private var scene: some View {
        let lesson = model.study?.lesson
        let step = lesson == nil ? NextStep(model, go: go) : nil
        return StationScene(level: lesson?.level ?? "N5", minHeight: 300, stop: lesson?.n) {
            if let lesson, let study = model.study {
                StationSign(level: lesson.level, above: "Bạn đang ở \(lesson.level), bài \(lesson.n)", title: lesson.title, ja: lesson.ja) { ends(lesson, study) }
            } else if let step {
                StationSign(level: "N5", title: step.title, detail: step.detail) {}
            }
            Spacer(minLength: 60)
            actions(lesson, step)
        }
    }

    private func ends(_ lesson: CourseLesson, _ study: CourseStudy) -> some View {
        let at = study.lessons.firstIndex(of: lesson) ?? 0
        return HStack {
            if at > 0 { neighbour(study.lessons[at - 1], back: true) } else { Text("Ga đầu tuyến").foregroundStyle(Sign.muted) }
            Spacer(minLength: 8)
            if at + 1 < study.lessons.count { neighbour(study.lessons[at + 1], back: false) } else { Text("Ga cuối tuyến").foregroundStyle(Sign.muted) }
        }.font(.subheadline.bold()).frame(minHeight: 44).padding(.horizontal, 14)
    }

    private func neighbour(_ lesson: CourseLesson, back: Bool) -> some View {
        NavigationLink { LessonScreen(lesson: lesson, model: model, open: open) } label: {
            Text(back ? "← Bài \(lesson.n)" : "Bài \(lesson.n) →").underline().frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel("Bài \(lesson.n), \(lesson.title)")
    }

    @ViewBuilder private func actions(_ lesson: CourseLesson?, _ step: NextStep?) -> some View {
        if let lesson, let study = model.study {
            let buttons = Group {
                Button("\(study.progress.learned.isEmpty ? "Học" : "Học tiếp") bài \(lesson.n)") { open(.lesson(lesson, .all)) }.buttonStyle(ActionStyle())
                Button("Đổi bài khác") { go(.line) }.buttonStyle(PlainStyle())
            }
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 10) { buttons.fixedSize() }
                VStack(alignment: .leading, spacing: 10) { buttons }
            }
        } else if let step, let label = step.label {
            Button(label, action: step.act).buttonStyle(ActionStyle())
        }
    }

    // MARK: Three days

    private func tickets(_ study: CourseStudy) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 10) {
                ForEach(0..<3, id: \.self) { index in
                    ticket(index, study).containerRelativeFrame(.horizontal)
                }
            }.fixedSize(horizontal: false, vertical: true).scrollTargetLayout()
        }
        .contentMargins(.horizontal, 26, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $day, anchor: .center)
        .scrollIndicators(.hidden)
        .defaultScrollAnchor(.center)
    }

    private func ticket(_ index: Int, _ study: CourseStudy) -> some View {
        let names = ["Hôm qua", "Hôm nay", "Ngày mai"]
        let tint = index == 1 ? Paper.route(study.lesson?.level ?? "N5").tint : Paper.surface
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(names[index]).font(.headline).accessibilityAddTraits(.isHeader)
                    Text(Self.dayName(index - 1)).font(.footnote.bold()).foregroundStyle(Paper.muted)
                }
                Spacer(minLength: 4)
                if index > 0 { turn(to: index - 1, "Xem " + names[index - 1].lowercased(), "chevron.left") }
                if index < 2 { turn(to: index + 1, "Xem " + names[index + 1].lowercased(), "chevron.right") }
            }
            switch index {
            case 0: yesterday(study.days.yesterday)
            case 1: today(study.days.today, study.lesson)
            default: tomorrow(study.days.tomorrow)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .paperCard(tint, width: index == 1 ? 3 : 2)
        .overlay(alignment: .leading) { notch.offset(x: -9) }
        .overlay(alignment: .trailing) { notch.offset(x: 9) }
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .accessibilityElement(children: .contain)
    }

    private var notch: some View {
        Circle().fill(Paper.canvas).strokeBorder(Paper.line, lineWidth: 2).frame(width: 18, height: 18).accessibilityHidden(true)
    }

    private func turn(to index: Int, _ label: String, _ symbol: String) -> some View {
        Button { withAnimation { day = index } } label: {
            Image(systemName: symbol).font(.subheadline.bold()).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(label)
    }

    static func dayName(_ offset: Int) -> String {
        name(of: Calendar.current.date(byAdding: .day, value: offset, to: .now) ?? .now)
    }

    private static func name(of date: Date) -> String {
        date.formatted(.dateTime.weekday(.wide).day().month(.defaultDigits).locale(Locale(identifier: "vi")))
    }

    @ViewBuilder private func yesterday(_ day: CourseDays.Yesterday) -> some View {
        if day.reviewed == 0 {
            Text(day.lastStudied == nil ? "Chưa có lượt học nào" : "Hôm qua nghỉ").font(.headline)
            Text(day.lastStudied.map { "Lần học gần nhất là \(Self.name(of: $0))." } ?? "Học vài thẻ hôm nay, mai bạn sẽ thấy lại ở đây.")
        } else {
            if let lesson = day.lesson { Text("Bài \(lesson.n) · \(lesson.title)").font(.headline) }
            if !day.fresh.isEmpty { Text(day.fresh.joined(separator: "、")).font(.headline) }
            Text("Đã học \(day.reviewed) thẻ" + (day.forgotten > 0 ? ", quên \(day.forgotten). Thẻ quên đã vào lịch ôn." : ", không quên thẻ nào."))
        }
    }

    @ViewBuilder private func today(_ day: CourseDays.Today, _ lesson: CourseLesson?) -> some View {
        VStack(spacing: 0) {
            task("Ôn thẻ đến hạn", day.review) { open(.due()) }
            if let lesson {
                if day.words.total > 0 { divider; task("Từ mới bài \(lesson.n)", day.words) { open(.lesson(lesson, .words)) } }
                if day.kanji.total > 0 { divider; task("Kanji mới", day.kanji) { open(.lesson(lesson, .kanji)) } }
                if day.grammar.total > 0 { divider; task("Ngữ pháp mới", day.grammar) { open(.lesson(lesson, .grammar)) } }
            }
            if day.again > 0 {
                divider
                Button { open(.due()) } label: {
                    Text("\(day.again) thẻ vừa học cần xem lại").underline().frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }.buttonStyle(.plain)
            }
        }
    }

    private var divider: some View {
        Line().stroke(Paper.line, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])).frame(height: 1.5)
    }

    private func task(_ name: String, _ count: CourseCount, _ act: @escaping () -> Void) -> some View {
        let done = count.done >= count.total
        return Button(action: act) {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 6).fill(done ? Paper.route("N5").fill : Paper.surface)
                    .strokeBorder(done ? Paper.onAction : Paper.line, lineWidth: 2).frame(width: 22, height: 22)
                    .overlay { if done { Image("icon-check").resizable().frame(width: 16, height: 16).foregroundStyle(Paper.onAction) } }
                Text(name)
                Spacer(minLength: 4)
                Text(count.total == 0 ? "hết" : "\(count.done)/\(count.total)").bold()
            }.multilineTextAlignment(.leading).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityLabel(name + ", " + (count.total == 0 ? "hết" : "\(count.done)/\(count.total)"))
            .accessibilityValue(done ? "Xong" : "Chưa xong")
    }

    @ViewBuilder private func tomorrow(_ day: CourseDays.Tomorrow) -> some View {
        Text(day.lesson.map { "Bài \($0.n) · \($0.title)" } ?? "Chỉ còn ôn tập").font(.headline)
        Text("Dự kiến \(day.due) thẻ đến hạn" + (day.fresh > 0 ? " và \(day.fresh) mục mới." : "."))
        Spacer(minLength: 0)
        CatView().frame(height: 48).frame(maxWidth: .infinity, alignment: .trailing).padding(.bottom, -10)
    }

    // MARK: Three lines

    private func lines(_ study: CourseStudy) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Tiến độ ba tuyến").font(.headline).accessibilityAddTraits(.isHeader)
            ForEach(study.levels, id: \.self) { level in
                let percent = study.percent(level)
                Button { line(level) } label: {
                    HStack(spacing: 10) {
                        TrainView(level: level).frame(width: 70)
                        LineTag(level: level)
                        VStack(alignment: .leading, spacing: 4) {
                            ProgressLine(share: percent, level: level)
                            Text("\(percent)% đã học").font(.subheadline)
                        }
                    }.frame(minHeight: 60).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
                    .accessibilityLabel("Tuyến \(level), \(percent)% đã học")
            }
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).paperCard()
    }
}

/// The station sign stays cream at night, like the real thing.
enum Sign {
    static let paper = Paper.pair(0xFFFDF7, 0xF7F1E4)
    static let frame = Color(rgb: 0x4B3F36)
    static let muted = Color(rgb: 0x5D4D40)
}

struct StationSign<Ends: View>: View {
    let level: String
    var above: String?
    let title: String
    var ja: String?
    var detail: String?
    @ViewBuilder let ends: Ends

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 3) {
                if let above { Text(above).font(.subheadline.bold()).foregroundStyle(Sign.muted) }
                Text(title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                if let ja { Text(ja).font(.headline) }
                if let detail { Text(detail).font(.subheadline.bold()).foregroundStyle(Sign.muted) }
            }.multilineTextAlignment(.center).padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity)
            Paper.route(level).fill.frame(height: 20).overlay {
                if above != nil {
                    RoundedRectangle(cornerRadius: 4).fill(Sign.paper).strokeBorder(Paper.here, lineWidth: 4).frame(width: 18, height: 18)
                }
            }
            ends
        }
        .foregroundStyle(Paper.onAction)
        .background(Sign.paper)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Sign.frame, lineWidth: 3))
        .background(alignment: .top) {
            HStack { hanger; Spacer(); hanger }.padding(.horizontal, 48).offset(y: -44)
        }
        .padding(.top, 40)
    }

    private var hanger: some View { Sign.frame.frame(width: 7, height: 46) }
}

struct StationScene<Content: View>: View {
    let level: String
    let minHeight: CGFloat
    /// The train comes in again at another stop.
    var stop: Int?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .padding(12)
            .frame(maxWidth: .infinity, minHeight: minHeight, alignment: .top)
            .background(StationView(level: level).id(stop))
            .clipShape(RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Paper.line, lineWidth: 3))
    }
}

private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        Path { $0.move(to: CGPoint(x: 0, y: rect.midY)); $0.addLine(to: CGPoint(x: rect.maxX, y: rect.midY)) }
    }
}

extension CourseStudy {
    var levels: [String] { ["N5", "N4", "N3"].filter { level in lessons.contains { $0.level == level } } }
}

struct LineTag: View {
    let level: String
    @ScaledMetric private var size: CGFloat = 38
    var body: some View {
        Text(level).font(.subheadline.bold()).foregroundStyle(Paper.onAction).frame(width: size, height: size)
            .background(Paper.route(level).fill, in: Circle())
    }
}

struct ProgressLine: View {
    let share: Int
    let level: String
    var body: some View {
        GeometryReader { frame in
            ZStack(alignment: .leading) {
                Paper.canvas
                Paper.route(level).fill.frame(width: frame.size.width * CGFloat(share) / 100)
            }
        }.frame(height: 13).clipShape(Capsule()).overlay(Capsule().strokeBorder(Paper.line, lineWidth: 2)).accessibilityHidden(true)
    }
}

struct StripView: View {
    let text: Text
    let label: String
    let act: () -> Void

    var body: some View {
        let button = Button(action: act) { Text(label).bold().underline().frame(minHeight: 44).contentShape(Rectangle()) }.buttonStyle(.plain)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { text; Spacer(minLength: 0); button }
            VStack(alignment: .leading, spacing: 0) { text.fixedSize(horizontal: false, vertical: true).padding(.top, 8); button }
        }
        .padding(.horizontal, 14).padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
        .paperCard(dash: [6, 4])
    }
}

struct ResumeStrip: View {
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    var body: some View {
        if let quick = model.quick, !quick.finished {
            StripView(text: Text("Đang làm dở, thẻ \(quick.position + 1)/\(quick.cards.count)"), label: "Làm tiếp") { open(.resume) }
        }
    }
}

struct HeldStrip: View {
    @ObservedObject var model: OfflineModel
    var body: some View {
        if let held = model.study?.held {
            StripView(text: Text("Đang giữ chỗ ở \(held.level) bài \(held.n)"), label: "Quay lại bài \(held.n)") {
                Task { _ = await model.jump(to: held.n) }
            }
        }
    }
}
