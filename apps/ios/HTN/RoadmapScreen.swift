import HTNCore
import SwiftUI

struct RoadmapScreen: View {
    @ObservedObject var model: OfflineModel
    @Binding var level: String?
    let open: (StudyStart) -> Void
    let go: (LearningTabs.Tab) -> Void

    var body: some View {
        let shown = level ?? model.study?.lesson?.level ?? "N5"
        NavigationStack {
            ScrollViewReader { reader in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        if let study = model.study {
                            HeldStrip(model: model).padding(.bottom, 12)
                            Text("Bấm bài nào cũng vào học được.").foregroundStyle(Paper.muted).padding(.bottom, 10)
                            stops(study, shown)
                        } else {
                            let step = NextStep(model, go: go)
                            VStack(alignment: .leading, spacing: 10) {
                                Text(step.title).font(.headline)
                                if let detail = step.detail { Text(detail) }
                                if let label = step.label { Button(label, action: step.act).buttonStyle(ActionStyle()) }
                            }.padding(14).frame(maxWidth: .infinity, alignment: .leading).paperCard().padding(.bottom, 14)
                            ResumeStrip(model: model, open: open).padding(.bottom, 14)
                            kana(level: "N5", last: true)
                        }
                    }.padding(16)
                }
                .onAppear { show(reader, shown) }
                .onChange(of: shown) { _, value in show(reader, value) }
                .onChange(of: model.study?.lesson?.n) { _, _ in show(reader, shown) }
            }
            .foregroundStyle(Paper.text).studySurface()
            .safeAreaInset(edge: .top, spacing: 0) { if let study = model.study { shelf(study, shown) } }
            .navigationTitle("Lộ trình").navigationBarTitleDisplayMode(.inline)
        }
    }

    private func show(_ reader: ScrollViewProxy, _ level: String) {
        guard let study = model.study else { return }
        let target = study.lesson.flatMap { $0.level == level ? $0.n : nil } ?? study.lessons.first { $0.level == level }?.n
        // Lines that start here keep their top in view.
        if let target, target != study.lessons.first(where: { $0.level == level })?.n { reader.scrollTo(target, anchor: .center) }
    }

    private func shelf(_ study: CourseStudy, _ shown: String) -> some View {
        HStack(spacing: 8) {
            ForEach(study.levels, id: \.self) { item in
                let route = Paper.route(item)
                let percent = study.percent(item)
                Button { level = item } label: {
                    VStack(spacing: 4) {
                        TrainView(level: item)
                        HStack { Text(item); Spacer(minLength: 2); Text("\(percent)%") }.font(.subheadline.bold())
                    }.padding(8).frame(maxWidth: .infinity)
                        .paperCard(item == shown ? route.tint : Paper.surface, line: item == shown ? route.fill : Paper.thin, width: item == shown ? 3 : 2)
                }.buttonStyle(.plain).accessibilityElement(children: .ignore)
                    .accessibilityLabel("Tuyến \(item), \(percent)% đã học")
                    .accessibilityAddTraits(item == shown ? [.isButton, .isSelected] : .isButton)
            }
        }
        // The names of the lines stay readable; the list below grows with the text size.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, 16).padding(.vertical, 8).foregroundStyle(Paper.text).background(Paper.canvas)
    }

    @ViewBuilder private func stops(_ study: CourseStudy, _ level: String) -> some View {
        let lessons = study.lessons.filter { $0.level == level }
        if level == "N5" { kana(level: level, last: false) }
        ForEach(Array(lessons.enumerated()), id: \.element.id) { index, lesson in
            // N3 has sixty lessons, so its line is read ten at a time.
            if level == "N3", index == 0 || (lesson.n - 1) / 10 != (lessons[index - 1].n - 1) / 10 {
                let first = (lesson.n - 1) / 10 * 10 + 1
                Text("Bài \(first)–\(first + 9)").font(.subheadline.bold()).foregroundStyle(Paper.muted)
                    .padding(.vertical, 8).accessibilityAddTraits(.isHeader)
            }
            let share = Course.percent(lesson.items, study.progress.learned)
            let current = lesson.n == study.lesson?.n
            let state = current ? "đang học, \(share)%" : share == 100 ? "đã xong" : share > 0 ? "đã học \(share)%" : "chưa học"
            let stamp = model.choices.stamp(lesson.n)
            NavigationLink { LessonScreen(lesson: lesson, model: model, open: open) } label: {
                Stop(mark: "\(lesson.n)", title: lesson.title, state: state, share: share, level: level, current: current,
                     first: index == 0 && level != "N5", last: index == lessons.count - 1, lesson: lesson, stamp: stamp)
            }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
                .accessibilityLabel("Bài \(lesson.n), \(lesson.title), \(state)" + (stamp == nil ? "" : ", có dấu ga")).id(lesson.n)
        }
    }

    private func kana(level: String, last: Bool) -> some View {
        NavigationLink { KanaScreen() } label: {
            Stop(mark: "あ", title: "Bảng chữ", state: "Hiragana và Katakana", share: 0, level: level, current: false, first: true, last: last)
        }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
            .accessibilityLabel("Bảng chữ, Hiragana và Katakana")
    }
}

private struct Stop: View {
    let mark: String
    let title: String
    let state: String
    let share: Int
    let level: String
    let current: Bool
    let first: Bool
    let last: Bool
    var lesson: CourseLesson?
    var stamp: Date?
    @ScaledMetric private var size: CGFloat = 44

    var body: some View {
        let route = Paper.route(level)
        HStack(spacing: 12) {
            ZStack {
                VStack(spacing: 0) {
                    (first ? Color.clear : route.fill).frame(width: 6)
                    (last ? Color.clear : route.fill).frame(width: 6)
                }
                Circle().fill(Paper.thin)
                    .overlay(Circle().trim(from: 0, to: CGFloat(share) / 100).stroke(route.fill, lineWidth: 6).rotationEffect(.degrees(-90)).padding(3))
                    .overlay(Circle().fill(share == 100 ? route.fill : Paper.surface).padding(6))
                    .overlay(Text(mark).font(.subheadline.bold()).foregroundStyle(share == 100 ? Paper.onAction : Paper.text).minimumScaleFactor(0.6).padding(7))
                    .frame(width: size, height: size)
            }.frame(width: size).frame(minHeight: 72)
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.headline)
                    Text(state).font(.subheadline).foregroundStyle(current ? Paper.text : Paper.muted)
                }
                if let lesson, let stamp { Spacer(minLength: 0); StampView(lesson: lesson, date: stamp).frame(width: 52, height: 52).rotationEffect(.degrees(-7)) }
            }.multilineTextAlignment(.leading).padding(.horizontal, 12).padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                .paperCard(current ? route.tint : Paper.surface, line: current ? Paper.here : Paper.thin, width: current ? 3 : 2)
                .padding(.vertical, 5)
        }.fixedSize(horizontal: false, vertical: true).contentShape(Rectangle())
    }
}
