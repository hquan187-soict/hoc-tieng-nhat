import HTNCore
import SwiftUI
import UIKit

/// Leaving half way drops the attempt. Only the stamp is kept.
struct MiniTestScreen: View {
    let lesson: CourseLesson
    @ObservedObject var model: OfflineModel
    let open: (StudyStart) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var questions: [MiniQuestion]?
    @State private var results: [Bool] = []
    @State private var missed: [String] = []
    @State private var index = 0
    @State private var tries = 0
    @State private var done: Done?

    struct Done { let good: Bool; let slipped: Bool }

    var body: some View {
        Group {
            if let questions {
                if index < questions.count { asked(questions[index], of: questions.count) }
                else {
                    MiniTestResult(lesson: lesson, model: model, questions: questions, results: results, missed: missed, open: open, again: start, back: { dismiss() })
                }
            } else { Text("Bài này chưa có mini test.").padding() }
        }
        .foregroundStyle(Paper.text).frame(maxWidth: .infinity, maxHeight: .infinity).studySurface()
        .navigationTitle("Mini test bài \(lesson.n)").navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .onAppear { if questions == nil { start() } }
    }

    private func start() {
        questions = MiniQuestion.test(lesson, model.sources)
        (results, missed, index, tries, done) = ([], [], 0, 0, nil)
    }

    private func settle(_ item: MiniQuestion, _ good: Bool, _ slipped: [String] = []) {
        done = Done(good: good, slipped: !slipped.isEmpty)
        UINotificationFeedbackGenerator().notificationOccurred(good ? .success : .error)
        // Only the first try counts. Trying again is for learning.
        guard results.count == index else { return }
        results.append(good && slipped.isEmpty)
        for id in good ? slipped : item.review where !missed.contains(id) { missed.append(id) }
    }

    private func next() { (index, tries, done) = (index + 1, 0, nil) }

    private func asked(_ item: MiniQuestion, of total: Int) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MiniTrack(level: lesson.level, total: total, results: results, index: index)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Câu \(index + 1)/\(total)").font(.subheadline.bold()).foregroundStyle(Paper.muted)
                    Text(item.ask).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    prompt(item)
                }
                Group {
                    switch item.kind {
                    case .words, .pictures: MatchBoard(item: item) { settle(item, true, $0) }
                    case .type: TypeAnswer(done: done != nil) { settle(item, item.isRight($0)) }
                    case .order: OrderAnswer(item: item, level: lesson.level, good: done?.good) { settle(item, item.isRight($0)) }
                    default: ChoiceAnswer(item: item, level: lesson.level, done: done != nil) { settle(item, item.isRight($0)) }
                    }
                }.id("\(index)-\(tries)")
            }.padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { if let done { verdict(item, done, last: index + 1 == total) } }
    }

    @ViewBuilder private func prompt(_ item: MiniQuestion) -> some View {
        switch item.kind {
        case .words, .pictures: Text("Bấm một ô bên trái, rồi bấm ô khớp bên phải.").foregroundStyle(Paper.muted)
        case .reading, .type:
            // The reading is the answer, so it is never shown here, whatever the setting.
            Text(item.entry?.text ?? "").font(.system(size: 40, weight: .bold, design: .rounded)).underline(true, color: Paper.route(lesson.level).fill)
            Text(item.entry?.senses.first?.meaning ?? "")
        case .blank:
            RubyText(item.before + (done == nil ? "　？　" : item.answer) + item.after, level: lesson.level, size: 25, bold: true)
            Text(item.meaning)
        case .order: Text(item.meaning)
        case .listen:
            if let clip = model.clips[item.clip] {
                ClipView(clip: clip, store: model.audioStore, title: "Bấm để nghe", transcript: done != nil).id(clip.id)
            }
            RubyText(item.prompt, level: lesson.level, size: 22, bold: true)
        }
    }

    private func verdict(_ item: MiniQuestion, _ done: Done, last: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                CatView().frame(width: 56)
                VStack(alignment: .leading, spacing: 4) {
                    if done.good { Text(done.slipped ? "Đã nối đủ, có lần nhầm." : tries > 0 ? "Đúng rồi. Điểm vẫn tính theo lần đầu." : "Đúng rồi.").font(.headline) }
                    else {
                        Text("Chưa đúng. Đáp án:").font(.headline)
                        RubyText(item.answer, level: lesson.level, size: 19, bold: true)
                    }
                    Text(item.why).font(.subheadline)
                }
            }
            HStack(spacing: 10) {
                if done.good { Button(last ? "Xem kết quả" : "Câu tiếp", action: next).buttonStyle(ActionStyle()) }
                else {
                    Button("Làm lại câu này") { (tries, self.done) = (tries + 1, nil) }.buttonStyle(ActionStyle())
                    Button(last ? "Xem kết quả" : "Câu tiếp", action: next).buttonStyle(PlainStyle())
                }
            }
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
            .background(done.good ? Paper.route("N5").tint : Paper.missTint)
            .overlay(alignment: .top) { (done.good ? Paper.route("N5").fill : Paper.miss).frame(height: 3) }
            .dynamicTypeSize(...DynamicTypeSize.accessibility1) // Larger text would cover the whole question.
    }
}

private struct MiniTrack: View {
    let level: String
    let total: Int
    let results: [Bool]
    let index: Int
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        GeometryReader { box in
            ZStack(alignment: .bottomLeading) {
                Image("track").resizable().scaledToFill().frame(width: box.size.width, height: box.size.height, alignment: .bottom)
                TrainView(level: level).frame(width: 74).offset(x: CGFloat(results.count) / CGFloat(total) * (box.size.width - 82), y: -21)
                    .animation(reduce ? nil : .timingCurve(0.3, 0.8, 0.3, 1, duration: 0.8), value: results.count)
                HStack(spacing: 0) {
                    ForEach(0..<total, id: \.self) { stop in
                        if stop > 0 { Spacer(minLength: 0) }
                        Circle().fill(results.indices.contains(stop) ? results[stop] ? Paper.route(level).fill : Paper.here : Color(rgb: 0xFFFDF7))
                            .strokeBorder(Color(rgb: 0x4B3F36), lineWidth: 3).frame(width: 14, height: 14)
                    }
                }.padding(.leading, 60).padding(.trailing, 14).padding(.bottom, 5)
            }
        }.frame(height: 104).clipShape(RoundedRectangle(cornerRadius: 18)).overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(Paper.line, lineWidth: 3))
            .accessibilityElement(children: .ignore).accessibilityLabel("Câu \(index + 1) trên \(total)")
    }
}

// MARK: The ways to answer

private struct ChoiceAnswer: View {
    let item: MiniQuestion
    let level: String
    let done: Bool
    let settle: (String) -> Void
    @State private var picked: String?

    var body: some View {
        VStack(spacing: 10) {
            ForEach(item.options, id: \.self) { option in
                Button { picked = option; settle(option) } label: { RubyText(option, level: level, size: 20, bold: true).allowsHitTesting(false) }
                    .buttonStyle(AnswerStyle(mark: !done ? .none : Ruby.plain(option) == Ruby.plain(item.answer) ? .good : option == picked ? .miss : .none))
                    .disabled(done).accessibilityLabel(Ruby.plain(option))
            }
        }
    }
}

private struct TypeAnswer: View {
    let done: Bool
    let settle: (String) -> Void
    @State private var text = ""
    @State private var composing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Gõ hiragana hoặc romaji đều được").font(.subheadline.bold())
            CompositionField(text: $text, composing: $composing, label: "Cách đọc", focus: true, submit: submit)
                .padding(.horizontal, 14).frame(minHeight: 52).paperCard().disabled(done)
            if !done { Button("Trả lời", action: submit).buttonStyle(ActionStyle()).disabled(text.trimmingCharacters(in: .whitespaces).isEmpty) }
        }
    }

    private func submit() {
        guard !done, !composing, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        settle(text)
    }
}

private struct OrderAnswer: View {
    let item: MiniQuestion
    let level: String
    let good: Bool?
    let settle: (String) -> Void
    @State private var put: [Int] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Flow { ForEach(put, id: \.self) { piece($0) { index in put.removeAll { $0 == index } } } }
                .frame(minHeight: 64, alignment: .bottomLeading).padding(.bottom, 8)
                .overlay(alignment: .bottom) { Paper.line.frame(height: 3) }
                .accessibilityElement(children: .contain).accessibilityLabel("Câu của bạn")
            Flow { ForEach(item.options.indices.filter { !put.contains($0) }, id: \.self) { piece($0) { put.append($0) } } }
                .accessibilityElement(children: .contain).accessibilityLabel("Các mảnh còn lại")
            if good == nil, put.count == item.options.count {
                Button("Trả lời") { settle(put.map { item.options[$0] }.joined()) }.buttonStyle(ActionStyle())
            }
        }
    }

    private func piece(_ index: Int, _ act: @escaping (Int) -> Void) -> some View {
        Button { act(index) } label: { RubyText(item.options[index], level: level, size: 20, bold: true).allowsHitTesting(false) }
            .buttonStyle(AnswerStyle(mark: good == nil ? .none : good == true ? .good : .miss, minHeight: 48)).fixedSize(horizontal: true, vertical: false)
            .disabled(good != nil).accessibilityLabel(Ruby.plain(item.options[index]))
    }
}

private struct Tile: Hashable {
    let right: Bool
    let pair: Int
}

private struct TileBounds: PreferenceKey {
    static let defaultValue: [Tile: Anchor<CGRect>] = [:]
    static func reduce(value: inout [Tile: Anchor<CGRect>], nextValue: () -> [Tile: Anchor<CGRect>]) { value.merge(nextValue()) { $1 } }
}

private struct MatchBoard: View {
    let item: MiniQuestion
    let settle: ([String]) -> Void
    @State private var chosen: Tile?
    @State private var joined: [Int] = []
    @State private var slipped: [String] = []
    @State private var bad: Set<Tile> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Grid(horizontalSpacing: 40, verticalSpacing: 10) {
                ForEach(item.pairs.indices, id: \.self) { row in
                    GridRow {
                        button(Tile(right: false, pair: row)) {
                            if item.kind == .pictures, let code = item.pairs[row].picture { PictureTile(code: code, size: 58) } else { WordText(entry: item.pairs[row].entry, size: 19) }
                        }.accessibilityLabel(item.kind == .pictures ? "Hình \(row + 1)" : item.pairs[row].entry.text)
                        let other = item.pairs[item.right[row]].entry
                        button(Tile(right: true, pair: item.right[row])) {
                            if item.kind == .pictures { WordText(entry: other, size: 19) } else { Text(other.senses.first?.meaning ?? "").font(.body.bold()).minimumScaleFactor(0.7) }
                        }.accessibilityLabel(item.kind == .pictures ? other.text : other.senses.first?.meaning ?? "")
                    }
                }
            }
            .overlayPreferenceValue(TileBounds.self) { bounds in
                GeometryReader { box in
                    ForEach(joined, id: \.self) { pair in
                        if let from = bounds[Tile(right: false, pair: pair)], let to = bounds[Tile(right: true, pair: pair)] {
                            let line = Self.rail(box[from], box[to])
                            line.stroke(Paper.line, lineWidth: 8)
                            line.stroke(Paper.route("N5").fill, lineWidth: 4)
                        }
                    }
                }.allowsHitTesting(false).accessibilityHidden(true)
            }
            Text(bad.isEmpty ? " " : "Hai ô này chưa khớp. Thử lại nhé.").font(.subheadline.bold()).foregroundStyle(Paper.miss)
        }
    }

    private static func rail(_ from: CGRect, _ to: CGRect) -> Path {
        Path { path in
            let middle = (from.maxX + to.minX) / 2
            path.move(to: CGPoint(x: from.maxX, y: from.midY))
            path.addCurve(to: CGPoint(x: to.minX, y: to.midY), control1: CGPoint(x: middle, y: from.midY), control2: CGPoint(x: middle, y: to.midY))
        }
    }

    private func button(_ tile: Tile, @ViewBuilder label: () -> some View) -> some View {
        Button { tap(tile) } label: { label().allowsHitTesting(false) }
            .buttonStyle(AnswerStyle(mark: joined.contains(tile.pair) ? .good : bad.contains(tile) ? .miss : chosen == tile ? .chosen : .none, minHeight: 62))
            .disabled(joined.contains(tile.pair)).accessibilityAddTraits(chosen == tile ? .isSelected : [])
            .anchorPreference(key: TileBounds.self, value: .bounds) { [tile: $0] }
    }

    private func tap(_ tile: Tile) {
        bad = []
        guard let first = chosen, first.right != tile.right else { chosen = tile; return }
        chosen = nil
        if first.pair == tile.pair {
            joined.append(tile.pair)
            if joined.count == item.pairs.count { settle(slipped) }
        } else {
            bad = [first, tile]
            for pair in [first.pair, tile.pair] where !slipped.contains(item.pairs[pair].entry.id) { slipped.append(item.pairs[pair].entry.id) }
        }
    }
}

// MARK: The stamp

private struct MiniTestResult: View {
    let lesson: CourseLesson
    @ObservedObject var model: OfflineModel
    let questions: [MiniQuestion]
    let results: [Bool]
    let missed: [String]
    let open: (StudyStart) -> Void
    let again: () -> Void
    let back: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var pressed = false
    @State private var inked = false
    @State private var failed = false

    var body: some View {
        let right = results.count { $0 }
        let passed = right >= MiniQuestion.pass
        let stamp = model.choices.stamp(lesson.n)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ZStack {
                    if let stamp { StampView(lesson: lesson, date: stamp).frame(width: 250, height: 250).rotationEffect(.degrees(-7)).opacity(inked ? 1 : 0) }
                    else { StampSlot(text: passed ? "Chỗ đóng dấu" : "Chưa đủ điểm\nđóng dấu").frame(width: 220, height: 220) }
                    if pressed { Image("hanko").offset(y: inked ? -260 : -70).opacity(inked ? 0 : 1).accessibilityHidden(true) }
                }.frame(maxWidth: .infinity, minHeight: 290).paperCard()
                Text("Bài \(lesson.n), \(lesson.title)").font(.subheadline.bold()).foregroundStyle(Paper.muted)
                Text("\(right)/\(questions.count) câu đúng").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                Text(passed ? stamp == nil ? "Đủ điểm rồi. Đóng dấu vào sổ thôi." : "Dấu đã nằm trên lộ trình của bạn."
                     : "Cần \(MiniQuestion.pass) câu để đóng dấu. Xem lại mấy câu dưới đây rồi thử lần nữa.")
                if !passed { Button("Làm lại mini test", action: again).buttonStyle(ActionStyle()) }
                else if stamp == nil { Button("Đóng dấu") { press() }.buttonStyle(ActionStyle()) }
                else { Button("Về bài \(lesson.n)", action: back).buttonStyle(ActionStyle()) }
                if failed { Text("Chưa lưu được. Bấm lại để thử.") }
                if right < questions.count {
                    Text("Câu cần xem lại").font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    ForEach(questions.indices.filter { !results[$0] }, id: \.self) { index in
                        summary(questions[index])
                        Divider()
                    }
                    if !missed.isEmpty { Button("Ôn các từ vừa sai") { open(.items(missed)) }.buttonStyle(PlainStyle()) }
                } else { Text("Không sai câu nào.") }
                if !passed || stamp == nil { Button("Về bài \(lesson.n)", action: back).buttonStyle(PlainStyle()) }
            }.padding(16)
        }.onAppear { inked = stamp != nil }
    }

    private func press() {
        failed = false
        Task {
            if !reduce { pressed = true }
            guard await model.stamp(lesson) else { (failed, pressed) = (true, false); return }
            if !reduce {
                try? await Task.sleep(for: .milliseconds(420))
                UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            }
            withAnimation(reduce ? nil : .easeOut(duration: 0.5)) { inked = true }
        }
    }

    @ViewBuilder private func summary(_ item: MiniQuestion) -> some View {
        switch item.kind {
        case .words, .pictures: Text(item.ask)
        case .listen: Text("Bài nghe: ") + Text(Ruby.plain(item.prompt) + " " + item.answer).bold()
        case .reading, .type: Text(item.entry?.text ?? "").bold() + Text(" \(item.answer), \(item.entry?.senses.first?.meaning ?? "")")
        case .blank: Text(Ruby.plain(item.before + item.answer + item.after)).bold() + Text(" " + item.meaning)
        case .order: Text(Ruby.plain(item.answer)).bold() + Text(" " + item.meaning)
        }
    }
}

struct StampSlot: View {
    let text: String
    var body: some View {
        Circle().strokeBorder(Paper.line, style: StrokeStyle(lineWidth: 2.5, dash: [6, 5]))
            .overlay { Text(text).font(.footnote.bold()).foregroundStyle(Paper.muted).multilineTextAlignment(.center).minimumScaleFactor(0.6).padding(8) }
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
}

/// The lines come from the web drawing; the words are set around it here.
struct StampView: View {
    let lesson: CourseLesson
    let date: Date

    var body: some View {
        // A mark without a time has no day to show.
        let day = date.timeIntervalSince1970 > 1 ? " · " + date.formatted(.dateTime.day(.twoDigits).month(.twoDigits).year().locale(Locale(identifier: "vi"))) : ""
        let size: CGFloat = lesson.ja.count > 9 ? 13 : lesson.ja.count > 6 ? 17 : 22
        Image("stamp").resizable().overlay {
            Canvas { context, frame in
                context.scaleBy(x: frame.width / 200, y: frame.height / 200)
                context.draw(Text(lesson.ja).font(.system(size: size, weight: .heavy, design: .rounded)), at: CGPoint(x: 100, y: 109))
                Self.arc(lesson.title, size: lesson.title.count > 22 ? 11 : 13, radius: 83, top: true, in: context)
                Self.arc("\(lesson.level) · bài \(lesson.n)\(day)", size: 13, radius: 82, top: false, in: context)
            }
        }
        .foregroundStyle(Paper.route(lesson.level).text)
        .accessibilityElement(children: .ignore).accessibilityLabel("Dấu ga bài \(lesson.n)\(day)")
    }

    private static func arc(_ text: String, size: CGFloat, radius: CGFloat, top: Bool, in context: GraphicsContext) {
        let letters = text.map { context.resolve(Text(String($0)).font(.system(size: size, weight: .heavy, design: .rounded))) }
        let widths = letters.map { $0.measure(in: CGSize(width: 100, height: 100)).width + 0.4 }
        var along = -widths.reduce(0, +) / 2
        for (letter, width) in zip(letters, widths) {
            var turned = context
            turned.translateBy(x: 100, y: 100)
            turned.rotate(by: .radians((along + width / 2) / radius * (top ? 1 : -1)))
            turned.draw(letter, at: CGPoint(x: 0, y: top ? -radius : radius))
            along += width
        }
    }
}
