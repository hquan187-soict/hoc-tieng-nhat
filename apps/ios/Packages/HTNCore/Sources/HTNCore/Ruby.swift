import Foundation

public struct JapaneseSegment: Equatable, Sendable {
    public let text: String
    public let reading: String?

    public init(_ text: String, reading: String? = nil) {
        self.text = text
        self.reading = reading
    }
}

/// Follow the level, always show, or hide the readings above kanji.
public enum RubyMode: String, CaseIterable, Sendable { case level, all, none }

/// Same rules as furigana.ts on the web; course-cases.json checks both.
public enum Ruby {
    private static let han = "々\u{4E00}-\u{9FFF}"
    private static let parts = try! NSRegularExpression(pattern: "([\(han)]+)\\[([^\\]]+)\\]|[^\\[\\]\(han)]+|[\(han)]+")
    private static let runs = try! NSRegularExpression(pattern: "[\(han)]+|[^\(han)]+")

    static func isKanji(_ letter: Character) -> Bool {
        letter.unicodeScalars.first.map { $0.value == 0x3005 || (0x4E00...0x9FFF).contains($0.value) } ?? false
    }

    public static func levels(_ entries: [KnowledgeEntry]) -> [Character: String] {
        Dictionary(entries.compactMap { entry in entry.kind == "kanji" ? entry.text.first.map { ($0, entry.level) } : nil }, uniquingKeysWith: { $1 })
    }

    /// Reads `学生[がくせい]です`.
    public static func segments(_ markup: String) -> [JapaneseSegment] {
        let text = markup as NSString
        return parts.matches(in: markup, range: NSRange(location: 0, length: text.length)).map { match in
            match.range(at: 1).location == NSNotFound ? JapaneseSegment(text.substring(with: match.range))
                : JapaneseSegment(text.substring(with: match.range(at: 1)), reading: text.substring(with: match.range(at: 2)))
        }
    }

    public static func plain(_ markup: String) -> String {
        markup.replacingOccurrences(of: #"\[[^\]]*\]"#, with: "", options: .regularExpression)
    }

    static func hiragana(_ text: String) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.map { letter in
            (0x30A1...0x30F6).contains(letter.value) ? Unicode.Scalar(letter.value - 0x60) ?? letter : letter
        }))
    }

    /// Puts a whole-word reading over the kanji only: 飲み and のみ give 飲[の]み.
    public static func align(_ text: String, _ reading: String) -> String {
        let source = text as NSString
        let pieces = runs.matches(in: text, range: NSRange(location: 0, length: source.length)).map { source.substring(with: $0.range) }
        func hard(_ piece: String) -> Bool { piece.first.map(isKanji) ?? false }
        guard pieces.contains(where: hard) else { return text }
        let pattern = "^" + pieces.map { hard($0) ? "(.+?)" : NSRegularExpression.escapedPattern(for: hiragana($0)) }.joined() + "$"
        let kana = hiragana(reading) as NSString
        guard let found = try? NSRegularExpression(pattern: pattern).firstMatch(in: kana as String, range: NSRange(location: 0, length: kana.length))
        else { return "\(text)[\(reading)]" }
        var next = 0
        return pieces.map { piece in
            guard hard(piece) else { return piece }
            next += 1
            return "\(piece)[\(kana.substring(with: found.range(at: next)))]"
        }.joined()
    }

    /// Drops the readings the learner no longer needs at this level.
    public static func visible(_ parts: [JapaneseSegment], level: String, mode: RubyMode, levels: [Character: String]) -> [JapaneseSegment] {
        parts.map { part in
            let shown = mode == .all || mode == .level && part.text.contains { letter in
                // Levels count down, so an easier one sorts after this one.
                isKanji(letter) && letter != "々" && !(levels[letter].map { $0 > level } ?? false)
            }
            return shown ? part : JapaneseSegment(part.text)
        }
    }

    /// N5 learners meet words with later kanji in kana first, with the kanji small beside it.
    public static func kanaFirst(_ text: String, level: String, mode: RubyMode, levels: [Character: String]) -> Bool {
        mode == .level && level == "N5" && text.contains { isKanji($0) && $0 != "々" && levels[$0] != "N5" }
    }

    /// The parts of a dictionary word with its reading.
    public static func word(_ text: String, _ reading: String) -> [JapaneseSegment] {
        let markup = align(text, reading)
        // A reading that does not line up with the kana sits over the whole word.
        return markup == "\(text)[\(reading)]" ? [JapaneseSegment(text, reading: reading)] : segments(markup)
    }
}
