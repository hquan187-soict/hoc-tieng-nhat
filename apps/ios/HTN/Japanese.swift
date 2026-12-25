import HTNCore
import SwiftUI

private struct KanjiLevels: EnvironmentKey { static let defaultValue: [Character: String] = [:] }

extension EnvironmentValues {
    /// The level each kanji is taught at, from the content on this iPhone.
    var kanjiLevels: [Character: String] {
        get { self[KanjiLevels.self] }
        set { self[KanjiLevels.self] = newValue }
    }
}

extension RubyMode {
    var label: String {
        switch self {
        case .level: "Theo cấp"
        case .all: "Luôn hiện"
        case .none: "Ẩn"
        }
    }
}

/// One setting for every screen, kept on this iPhone.
struct RubyControl: View {
    @AppStorage("htn-ruby") private var mode = RubyMode.level
    var body: some View {
        HStack {
            Text("Phiên âm").font(.subheadline.bold())
            Picker("Phiên âm", selection: $mode) {
                ForEach(RubyMode.allCases, id: \.self) { Text($0.label).tag($0) }
            }.pickerStyle(.segmented)
        }
    }
}

/// A sentence written as `学生[がくせい]です`, or already cut into parts.
struct RubyText: View {
    let parts: [JapaneseSegment]
    let level: String
    var size: CGFloat = 17
    var bold = false
    var center = false
    var color = Paper.text
    @AppStorage("htn-ruby") private var mode = RubyMode.level
    @Environment(\.kanjiLevels) private var levels

    var body: some View {
        JapaneseText(Ruby.visible(parts, level: level, mode: mode, levels: levels), furigana: true,
                     style: .init(size: size, bold: bold, center: center, fits: true, color: UIColor(color)))
    }
}

extension RubyText {
    init(_ markup: String, level: String, size: CGFloat = 17, bold: Bool = false, center: Bool = false) {
        self.init(parts: Ruby.segments(markup), level: level, size: size, bold: bold, center: center)
    }
}

/// A dictionary word. Single kanji keep their readings for later.
struct WordText: View {
    let entry: KnowledgeEntry
    var size: CGFloat = 20
    /// On a card the kanji stands under the kana.
    var stacked = false
    @AppStorage("htn-ruby") private var mode = RubyMode.level
    @Environment(\.kanjiLevels) private var levels

    var body: some View {
        content.accessibilityElement(children: .ignore).accessibilityAddTraits(.isStaticText).accessibilityLabel(entry.text)
    }

    @ViewBuilder private var content: some View {
        let reading = entry.kind == "vocabulary" ? entry.readings.first ?? entry.text : entry.text
        if reading == entry.text {
            Text(entry.text).font(.system(size: size, weight: .bold, design: .rounded)).minimumScaleFactor(0.45)
        } else if Ruby.kanaFirst(entry.text, level: entry.level, mode: mode, levels: levels) {
            let kana = Text(reading).font(.system(size: size, weight: .bold, design: .rounded))
            let small = Text(entry.text).font(.system(size: size * (stacked ? 0.42 : 0.72), design: .rounded)).foregroundStyle(Paper.muted)
            if stacked { VStack(spacing: 6) { kana.minimumScaleFactor(0.45).lineLimit(1); small } }
            else {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) { kana; small }
                    VStack(spacing: 0) { kana.minimumScaleFactor(0.6).lineLimit(1); small }
                }
            }
        } else {
            RubyText(parts: Ruby.word(entry.text, reading), level: entry.level,
                     size: stacked ? min(size, 290 / CGFloat(max(1, entry.text.count))) : size, bold: true, center: stacked)
        }
    }
}

struct SayButton: View {
    let text: String
    let say: (String) -> Void
    var body: some View {
        Button { say(text) } label: { ArtIcon("speaker").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
            .buttonStyle(.plain).foregroundStyle(Paper.link).accessibilityLabel("Nghe " + text)
    }
}

/// OpenMoji pictures have dark outlines, so they always lie on paper.
struct PictureTile: View {
    let code: String
    var size: CGFloat = 50
    var body: some View {
        Image("hinh-" + code).resizable().scaledToFit().frame(width: size, height: size)
            .background(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(Color(rgb: 0xF3EAD8)) : .clear }), in: RoundedRectangle(cornerRadius: 10))
            .accessibilityHidden(true)
    }
}

enum Mark { case none, chosen, good, miss }

/// An answer to tap. Its colour says what came of it, and VoiceOver says it too.
struct AnswerStyle: ButtonStyle {
    var mark = Mark.none
    var minHeight: CGFloat = 60

    func makeBody(configuration: Configuration) -> some View {
        let (fill, line): (Color, Color) = switch mark {
        case .none: (configuration.isPressed ? Paper.canvas : Paper.surface, Paper.line)
        case .chosen: (Paper.route("N4").tint, Paper.route("N4").fill)
        case .good: (Paper.route("N5").tint, Paper.route("N5").fill)
        case .miss: (Paper.missTint, Paper.miss)
        }
        configuration.label.font(.title3.bold()).multilineTextAlignment(.center).padding(.horizontal, 10).padding(.vertical, 6)
            .frame(maxWidth: .infinity, minHeight: minHeight).foregroundStyle(Paper.text)
            .paperCard(fill, line: line, width: mark == .none ? 2 : 3).contentShape(Rectangle())
    }
}

/// Puts views in lines, like words in a sentence.
struct Flow: Layout {
    var spacing: CGFloat = 8

    private func rows(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        var (x, y, line): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
        let frames = subviews.map { view -> CGRect in
            let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
            if x > 0, x + size.width > width { (x, y, line) = (0, y + line + spacing, 0) }
            defer { x += size.width + spacing; line = max(line, size.height) }
            return CGRect(origin: CGPoint(x: x, y: y), size: size)
        }
        return (frames, y + line)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        return CGSize(width: width, height: rows(width, subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, frame) in zip(subviews, rows(bounds.width, subviews).frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }
}

/// One play button for a recorded clip. The lines appear only when `transcript` allows it.
struct ClipView: View {
    let clip: VerifiedPlaylist.Clip
    let store: OfflineAudioStore?
    let title: String
    let transcript: Bool
    /// The first clip on a page is made ready before anyone taps it.
    var first = true
    @EnvironmentObject private var player: OfflinePlayer
    private var mine: Bool { player.studyClip?.id == clip.id }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 14) {
                Button { Task { await toggle() } } label: { ArtIcon(mine && player.playing ? "pause" : "play", size: 28) }
                    .buttonStyle(RoundStyle()).accessibilityLabel(mine && player.playing ? "Dừng bài nghe" : "Phát bài nghe")
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.headline)
                    Text(!mine && player.status.hasPrefix("Không mở được") ? player.status : "Nghe lại bao nhiêu lần cũng được.")
                        .font(.subheadline).foregroundStyle(Paper.muted)
                }
            }
            if transcript, let lesson = clip.lesson {
                let now = mine && player.playing ? lesson.sentence(at: player.position)?.start : nil
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(lesson.segments ?? [], id: \.start) { line in
                        RubyText(parts: line.ruby?.map { JapaneseSegment($0.text, reading: $0.reading) } ?? [JapaneseSegment(line.text)], level: lesson.level)
                            .padding(.horizontal, 8).padding(.vertical, 2).frame(maxWidth: .infinity, alignment: .leading)
                            .background(now == line.start ? Paper.route(lesson.level).tint : .clear, in: RoundedRectangle(cornerRadius: 8))
                    }
                    if lesson.segments == nil { Text(lesson.content) }
                }
            }
        }
        .task(id: clip.id) { if first, let store { await player.prepare(clip, store: store) } }
        .onDisappear { if mine { player.stop() } }
    }

    private func toggle() async {
        if mine && player.playing { player.pause(); return }
        if !mine, let store { await player.prepare(clip, store: store) }
        if mine { player.resume() }
    }
}

private struct RoundStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.frame(width: 60, height: 60).foregroundStyle(Paper.text)
            .background(configuration.isPressed ? Paper.canvas : Paper.surface, in: Circle())
            .overlay(Circle().strokeBorder(Paper.line, lineWidth: 2)).contentShape(Circle())
    }
}
