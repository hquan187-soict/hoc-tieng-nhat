import HTNCore
import SwiftUI

struct LessonScreen: View {
    private enum Part: String, CaseIterable {
        case words = "Từ vựng", kanji = "Kanji", grammar = "Ngữ pháp", listening = "Nghe"

        var only: NewItems? {
            switch self {
            case .words: .words
            case .kanji: .kanji
            case .grammar: .grammar
            case .listening: nil
            }
        }
    }

    @State private var lesson: CourseLesson
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    @StateObject private var audio = LessonAudio()
    @State private var part = Part.words
    @State private var asking = false
    @State private var message = ""
    private var tint: Color { Paper.route(lesson.level).tint }
    private var learned: Set<String> { model.study?.progress.learned ?? [] }

    init(lesson: CourseLesson, model: OfflineModel, open: @escaping (StudyStart) -> Void) {
        _lesson = State(initialValue: lesson)
        self.model = model
        self.open = open
    }

    var body: some View {
        let entries = lesson.items.compactMap { model.sources.entries[$0] }
        let clips = (lesson.listening ?? []).compactMap { model.clips[$0] }
        let count = model.study?.batch(lesson, entries: entries) ?? CourseSplit()
        let left = lesson.items.count { !learned.contains($0) }
        let stamp = model.choices.stamp(lesson.n)
        let testable = MiniQuestion.test(lesson, model.sources) != nil
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                StationScene(level: lesson.level, minHeight: 330, stop: lesson.n) {
                    StationSign(level: lesson.level, above: "\(lesson.level) · Bài \(lesson.n)", title: lesson.title, ja: lesson.ja) { ends }
                }
                lead(count, left)
                RubyControl()
                platforms(entries, clips)
                content(entries, clips, count)
                if testable { pass(stamp, gold: left == 0 && stamp == nil) }
                close(left, gold: left == 0 && !(testable && stamp == nil))
            }.padding(16)
        }
        .foregroundStyle(Paper.text).studySurface()
        .navigationTitle("Bài \(lesson.n)").navigationBarTitleDisplayMode(.inline)
        .task { await audio.prepare(store: model.audioStore) }
        .onDisappear { audio.close() }
    }

    private var ends: some View {
        let all = model.study?.lessons ?? []
        let at = all.firstIndex { $0.n == lesson.n } ?? 0
        return HStack {
            if at > 0 { neighbour(all[at - 1], "← Bài \(all[at - 1].n)") } else { Text("Ga đầu tuyến").foregroundStyle(Sign.muted) }
            Spacer(minLength: 8)
            if at + 1 < all.count { neighbour(all[at + 1], "Bài \(all[at + 1].n) →") } else { Text("Ga cuối tuyến").foregroundStyle(Sign.muted) }
        }.font(.subheadline.bold()).frame(minHeight: 44).padding(.horizontal, 14)
    }

    private func neighbour(_ next: CourseLesson, _ label: String) -> some View {
        Button { (lesson, part, message) = (next, .words, "") } label: { Text(label).underline().frame(minHeight: 44).contentShape(Rectangle()) }
            .buttonStyle(.plain).accessibilityLabel("Bài \(next.n), \(next.title)")
    }

    @ViewBuilder private func lead(_ count: CourseSplit, _ left: Int) -> some View {
        let done = lesson.items.count - left
        let again = model.study?.lesson?.n == lesson.n && done > 0 && count.total > 0
        let button = Button(again ? "Học tiếp \(count.total) mục" : "Học bài này") { open(.lesson(lesson, .all)) }.buttonStyle(ActionStyle())
        let text = VStack(alignment: .leading, spacing: 2) {
            Text("Đã học \(done)/\(lesson.items.count) mục, \(Course.percent(lesson.items, learned))%").font(.subheadline.bold())
            if left > 0, count.total > 0 {
                Text([(count.words, "từ"), (count.kanji, "kanji"), (count.grammar, "ngữ pháp")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: ", "))
                    .font(.subheadline).foregroundStyle(Paper.muted)
            }
        }
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { if left > 0 { button.fixedSize() }; text }
            VStack(alignment: .leading, spacing: 10) { if left > 0 { button }; text }
        }
    }

    // MARK: Four platforms

    private func own(_ part: Part, _ entries: [KnowledgeEntry], _ clips: [VerifiedPlaylist.Clip]) -> (all: Int, done: Int) {
        guard let kind = part.only?.kind else { return (clips.count, clips.count { model.choices.known.contains($0.id) }) }
        let rows = entries.filter { $0.kind == kind }
        return (rows.count, rows.count { learned.contains($0.id) })
    }

    private func platforms(_ entries: [KnowledgeEntry], _ clips: [VerifiedPlaylist.Clip]) -> some View {
        let shown = Part.allCases.enumerated().map { (number: $0.offset + 1, part: $0.element, count: own($0.element, entries, clips)) }.filter { $0.count.all > 0 }
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible())], spacing: 8) {
            ForEach(shown, id: \.part) { number, item, count in
                let state = item == .listening && count.all < 2 ? (count.done > 0 ? "đã nghe" : "chưa nghe")
                    : "\(count.done)/\(count.all) \(item == .listening ? "đã nghe" : "đã học")"
                Button { part = item } label: {
                    HStack(spacing: 10) {
                        Text("\(number)").font(.headline).foregroundStyle(item == part ? Paper.onAction : Paper.text).frame(width: 36, height: 36)
                            .background(item == part ? Paper.route(lesson.level).fill : Paper.canvas, in: RoundedRectangle(cornerRadius: 8))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.rawValue).font(.headline)
                            Text(state).font(.footnote).foregroundStyle(item == part ? Paper.text : Paper.muted)
                        }
                        Spacer(minLength: 0)
                    }.padding(.horizontal, 10).padding(.top, 10).padding(.bottom, 14).frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay(alignment: .bottomLeading) {
                            GeometryReader { box in Paper.route(lesson.level).fill.frame(width: box.size.width * CGFloat(count.done) / CGFloat(count.all)) }.frame(height: 6)
                        }
                        .background(item == part ? tint : Paper.surface).clipShape(RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Paper.line, lineWidth: 2)).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityLabel("\(item.rawValue), \(state)")
                    .accessibilityAddTraits(item == part ? [.isButton, .isSelected] : .isButton)
            }
        }
    }

    @ViewBuilder private func content(_ entries: [KnowledgeEntry], _ clips: [VerifiedPlaylist.Clip], _ next: CourseSplit) -> some View {
        let rows = entries.filter { $0.kind == part.only?.kind }
        switch part {
        case .words:
            let fresh = rows.filter { !learned.contains($0.id) }
            let groups: [(String, String, [KnowledgeEntry])] = [("Từ mới tiếp theo", "Dễ và hay dùng xếp trước", Array(fresh.prefix(next.words))),
                ("Còn lại", "", Array(fresh.dropFirst(next.words))), ("Đã học", "", rows.filter { learned.contains($0.id) })]
            ForEach(groups.filter { !$0.2.isEmpty }, id: \.0) { title, note, list in
                heading(title, "\(list.count) từ" + (note.isEmpty ? "" : ". " + note))
                VStack(spacing: 0) {
                    ForEach(list) { entry in
                        if entry.id != list.first?.id { Divider() }
                        WordRow(entry: entry, model: model, learned: learned.contains(entry.id), say: say)
                    }
                }.padding(.horizontal, 12).paperCard(line: Paper.thin)
            }
        case .kanji:
            heading("Kanji của bài", "\(rows.count) chữ")
            ForEach(rows) { entry in kanji(entry, entries) }
        case .grammar:
            heading("Mẫu câu của bài", "\(rows.count) mẫu")
            ForEach(rows) { entry in grammar(entry) }
        case .listening:
            heading("Nghe và trả lời", "Lời thoại hiện ra sau khi bạn chọn")
            ForEach(clips) { clip in
                LessonListening(clip: clip, model: model, first: clip.id == clips.first?.id).padding(14).frame(maxWidth: .infinity, alignment: .leading).paperCard()
            }
        }
        if audio.failed { Text(audio.status) }
        if let only = part.only, rows.contains(where: { !learned.contains($0.id) }) {
            Button("Chỉ học \(part.rawValue.lowercased())") { open(.lesson(lesson, only)) }.buttonStyle(PlainStyle())
        }
    }

    private func heading(_ title: String, _ note: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Text(note).font(.subheadline).foregroundStyle(Paper.muted)
        }
    }

    private func say(_ text: String) { Task { await audio.pronounce(text, store: model.audioStore) } }

    private func kanji(_ entry: KnowledgeEntry, _ words: [KnowledgeEntry]) -> some View {
        // Words of this lesson come first, then easier or equal words from the rest.
        let own = words.filter { $0.kind == "vocabulary" && $0.text.contains(entry.text) }
        let rest = own.count > 1 ? [] : (model.pack?.entries ?? []).lazy.filter { word in
            word.kind == "vocabulary" && word.level >= entry.level && word.text.contains(entry.text) && !own.contains { $0.id == word.id }
        }.prefix(2 - own.count).map { $0 }
        return HStack(alignment: .top, spacing: 14) {
            NavigationLink { KnowledgeDetail(entry: entry, entries: model.pack?.entries ?? []) } label: {
                Text(entry.text).font(.system(size: 44, weight: .bold)).frame(width: 72, height: 72)
                    .background { ZStack { Rectangle().fill(Paper.thin).frame(width: 1); Rectangle().fill(Paper.thin).frame(height: 1) } }
                    .paperCard()
            }.buttonStyle(.plain)
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.senses.first?.meaning ?? "").font(.headline)
                Text(entry.readings.prefix(4).joined(separator: "、")).foregroundStyle(Paper.muted)
                if learned.contains(entry.id) { LearnedTag(level: lesson.level) }
                ForEach(own.prefix(2) + rest) { word in
                    let meaning = Text(word.senses.first?.meaning ?? "").font(.subheadline).foregroundStyle(Paper.muted)
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .bottom, spacing: 8) { WordText(entry: word, size: 17); meaning }
                        VStack(alignment: .leading, spacing: 0) { WordText(entry: word, size: 17); meaning }
                    }
                }
            }
            Spacer(minLength: 0)
            SayButton(text: entry.text, say: say)
        }.padding(12).paperCard(line: Paper.thin)
    }

    private func grammar(_ entry: KnowledgeEntry) -> some View {
        let note = entry.grammarNote
        return HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
                NavigationLink { KnowledgeDetail(entry: entry, entries: model.pack?.entries ?? []) } label: {
                    Text(entry.text).font(.title2.bold()).frame(minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(.plain)
                Text(note.use)
                if learned.contains(entry.id) { LearnedTag(level: lesson.level) }
                if !entry.formation.isEmpty { RubyText(model.sources.sentence(entry), level: entry.level, size: 20) }
                if !note.sentence.isEmpty { Text(note.sentence).foregroundStyle(Paper.muted) }
            }
            Spacer(minLength: 0)
            SayButton(text: entry.formation.isEmpty ? entry.text : entry.formation, say: say)
        }.padding(12).paperCard(line: Paper.thin)
    }

    // MARK: The end of the lesson

    private func pass(_ date: Date?, gold: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
                if let date { StampView(lesson: lesson, date: date).frame(width: 96, height: 96) } else { StampSlot(text: "Chỗ đóng\ndấu ga").frame(width: 92, height: 92) }
                VStack(alignment: .leading, spacing: 4) {
                    Text(date == nil ? "Mini test cuối bài" : "Bạn đã có dấu ga này").font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    Text("\(lesson.test?.count ?? 10) câu, khoảng 4 phút. Đúng \(MiniQuestion.pass) câu là được đóng dấu. Làm lúc nào cũng được.").font(.subheadline)
                }
            }
            let link = NavigationLink(date == nil ? "Làm mini test" : "Làm lại") { MiniTestScreen(lesson: lesson, model: model, open: open) }
            if gold { link.buttonStyle(ActionStyle()) } else { link.buttonStyle(PlainStyle()) }
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).paperCard(tint)
    }

    @ViewBuilder private func close(_ left: Int, gold: Bool) -> some View {
        let check = Button("Kiểm tra nhanh \(min(10, lesson.items.count)) câu") { open(.check(lesson)) }
        if gold { check.buttonStyle(ActionStyle()) } else { check.buttonStyle(PlainStyle()) }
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
    }

    private func mark(_ known: Bool) {
        Task { message = await model.mark(lesson, known: known) ? "" : "Chưa lưu được. Thử lại." }
    }
}

struct LearnedTag: View {
    let level: String
    var body: some View {
        HStack(spacing: 4) { ArtIcon("check", size: 14); Text("Đã học").font(.caption.bold()) }.foregroundStyle(Paper.route(level).text)
            .accessibilityElement(children: .combine)
    }
}

/// A word with its picture and its sound. Tapping the word opens the full entry.
struct WordRow: View {
    let entry: KnowledgeEntry
    @ObservedObject var model: OfflineModel
    var learned = false
    var note: String?
    let say: (String) -> Void

    var body: some View {
        HStack(spacing: 8) {
            NavigationLink { KnowledgeDetail(entry: entry, entries: model.pack?.entries ?? []) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    WordText(entry: entry)
                    Text(entry.senses.map(\.meaning).joined(separator: " · "))
                    if let note { Text(note).font(.subheadline).foregroundStyle(Paper.muted) }
                    if learned { LearnedTag(level: entry.level) }
                }.multilineTextAlignment(.leading).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
            if let code = model.sources.extras.pictures[entry.id] { PictureTile(code: code) }
            SayButton(text: entry.text, say: say)
        }.padding(.vertical, 8)
    }
}

private struct LessonListening: View {
    let clip: VerifiedPlaylist.Clip
    @ObservedObject var model: OfflineModel
    let first: Bool
    @State private var picked: Set<String> = []

    var body: some View {
        if let row = clip.lesson {
            let (prompt, options) = model.sources.listeningText(row)
            let right = picked.contains(row.answer)
            VStack(alignment: .leading, spacing: 14) {
                ClipView(clip: clip, store: model.audioStore, title: "Bài nghe của bài này", transcript: !picked.isEmpty, first: first)
                RubyText(prompt, level: row.level, size: 20, bold: true)
                VStack(spacing: 8) {
                    ForEach(options, id: \.self) { option in
                        let value = Ruby.plain(option)
                        Button {
                            picked.insert(value)
                            if value == row.answer { Task { await model.heard(clip.id) } }
                        } label: { RubyText(option, level: row.level, size: 19).allowsHitTesting(false) }
                            .buttonStyle(AnswerStyle(mark: !picked.contains(value) ? .none : value == row.answer ? .good : .miss, minHeight: 52))
                            .disabled(right).accessibilityLabel(value)
                    }
                }
                if right { Text("Đúng rồi. ").bold() + Text(row.explanation) }
                else if !picked.isEmpty { Text("Chưa đúng. Đọc lời thoại rồi chọn lại nhé.").bold() }
            }
        }
    }
}
