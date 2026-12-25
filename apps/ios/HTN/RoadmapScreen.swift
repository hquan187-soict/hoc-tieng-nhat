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
            NavigationLink { LessonScreen(lesson: lesson, model: model, open: open) } label: {
                Stop(mark: "\(lesson.n)", title: lesson.title, state: state, share: share, level: level, current: current,
                     first: index == 0 && level != "N5", last: index == lessons.count - 1)
            }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
                .accessibilityLabel("Bài \(lesson.n), \(lesson.title), \(state)").id(lesson.n)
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
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(state).font(.subheadline).foregroundStyle(current ? Paper.text : Paper.muted)
            }.multilineTextAlignment(.leading).padding(.horizontal, 12).padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
                .paperCard(current ? route.tint : Paper.surface, line: current ? Paper.here : Paper.thin, width: current ? 3 : 2)
                .padding(.vertical, 5)
        }.fixedSize(horizontal: false, vertical: true).contentShape(Rectangle())
    }
}

struct LessonScreen: View {
    let lesson: CourseLesson
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    @State private var asking = false
    @State private var message = ""

    var body: some View {
        let learned = model.study?.progress.learned ?? []
        let done = lesson.items.count { learned.contains($0) }
        let left = lesson.items.count - done
        let byId = Dictionary((model.pack?.entries ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let entries = lesson.items.compactMap { byId[$0] }
        PaperList {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 12) {
                        LineTag(level: lesson.level)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(lesson.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                            Text(lesson.ja).font(.headline)
                        }
                    }
                    ProgressLine(share: Course.percent(lesson.items, learned), level: lesson.level)
                    Text("Đã học \(done)/\(lesson.items.count) mục, \(Course.percent(lesson.items, learned))%")
                    if left > 0 { Button("Học bài này") { open(.lesson(lesson, .all)) }.buttonStyle(ActionStyle()) }
                    let check = Button("Kiểm tra nhanh \(min(10, lesson.items.count)) câu") { open(.check(lesson)) }
                    if left > 0 { check.buttonStyle(PlainStyle()) } else { check.buttonStyle(ActionStyle()) }
                    if left > 0 {
                        Button("Tôi đã biết bài này") { asking = true }.buttonStyle(PlainStyle())
                            .confirmationDialog("Đánh dấu \(left) mục là đã biết?", isPresented: $asking, titleVisibility: .visible) {
                                Button("Đánh dấu đã biết") { mark(true) }
                                Button("Thôi", role: .cancel) {}
                            } message: { Text("Các mục này sẽ không vào phần từ mới nữa.") }
                    } else if lesson.items.contains(where: model.choices.known.contains) {
                        Button("Bỏ đánh dấu đã biết") { mark(false) }.buttonStyle(PlainStyle())
                    }
                    if !message.isEmpty { Text(message) }
                }.padding(.vertical, 6)
            }
            ForEach([("vocabulary", "Từ vựng"), ("kanji", "Kanji"), ("grammar", "Ngữ pháp")], id: \.0) { kind, label in
                let rows = entries.filter { $0.kind == kind }
                if !rows.isEmpty {
                    Section("\(label) · \(rows.count)") {
                        ForEach(rows) { entry in
                            NavigationLink { KnowledgeDetail(entry: entry, entries: model.pack?.entries ?? []) } label: { row(entry, learned.contains(entry.id)) }
                        }
                    }
                }
            }
        }.navigationTitle("Bài \(lesson.n)").navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ entry: KnowledgeEntry, _ learned: Bool) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.text).font(.title3.bold())
                let readings = entry.readings.filter { $0 != entry.text }.prefix(3)
                if !readings.isEmpty { Text(readings.joined(separator: "、")).font(.subheadline).foregroundStyle(Paper.muted) }
                Text(entry.senses.map(\.meaning).joined(separator: " · "))
            }
            Spacer(minLength: 4)
            if learned {
                ArtIcon("check", size: 16).foregroundStyle(Paper.onAction).padding(4).background(Paper.route(lesson.level).fill, in: Circle())
                    .accessibilityElement().accessibilityLabel("Đã học")
            }
        }
    }

    private func mark(_ known: Bool) {
        Task { message = await model.mark(lesson, known: known) ? "" : "Chưa lưu được. Thử lại." }
    }
}

struct KanaScreen: View {
    // The same rows as `kana` in apps/web/src/curriculum-model.ts.
    private let tables = [
        ("Hiragana", ["あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも", "やゆよ", "らりるれろ", "わをん"]),
        ("Katakana", ["アイウエオ", "カキクケコ", "サシスセソ", "タチツテト", "ナニヌネノ", "ハヒフヘホ", "マミムメモ", "ヤユヨ", "ラリルレロ", "ワヲン"]),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(tables, id: \.0) { name, rows in
                    Text(name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    Grid(horizontalSpacing: 6, verticalSpacing: 6) {
                        ForEach(rows, id: \.self) { row in
                            GridRow {
                                ForEach(Array(row).map(String.init), id: \.self) { letter in
                                    Text(letter).font(.title2.bold()).minimumScaleFactor(0.5).frame(maxWidth: .infinity, minHeight: 48).paperCard(line: Paper.thin)
                                }
                                ForEach(row.count..<5, id: \.self) { _ in Color.clear.frame(height: 1) }
                            }
                        }
                    }
                }
                Text("Đọc được bảng này thì các bài sau nhẹ hơn nhiều. Bảng chữ không tính vào tiến độ.").foregroundStyle(Paper.muted)
            }.padding(16)
        }.foregroundStyle(Paper.text).studySurface().navigationTitle("Bảng chữ").navigationBarTitleDisplayMode(.inline)
    }
}
