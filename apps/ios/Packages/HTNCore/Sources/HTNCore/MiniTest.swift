import Foundation

/// One place in the mini test holds a few of these, made and checked when the content is built.
public struct CourseSlot: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case words, pictures, reading, blank, type, order, listen }
    public let k: Kind
    public var id: String?
    public var ids: [String]?
    /// For `reading` the right answer comes first. For `blank` all of them are wrong.
    public var o: [String]?

    var valid: Bool {
        switch k {
        case .words, .pictures: ids != nil
        case .reading, .blank: id != nil && o != nil
        case .type, .order, .listen: id != nil
        }
    }
}

/// Readings and pictures that the content packs have no room for. Keys are entry or listening ids.
public struct CourseExtras: Codable, Equatable, Sendable {
    public var ruby: [String: String] = [:]
    public var pictures: [String: String] = [:]

    public init(ruby: [String: String] = [:], pictures: [String: String] = [:]) {
        self.ruby = ruby
        self.pictures = pictures
    }
}

public struct MiniSources: Sendable {
    public var entries: [String: KnowledgeEntry]
    public var listening: [String: ListeningLesson]
    public var extras: CourseExtras

    public init(entries: [String: KnowledgeEntry] = [:], listening: [String: ListeningLesson] = [:], extras: CourseExtras = CourseExtras()) {
        self.entries = entries
        self.listening = listening
        self.extras = extras
    }

    /// The question and its choices with readings. The choices keep the order of `row.choices`.
    public func listeningText(_ row: ListeningLesson) -> (prompt: String, options: [String]) {
        let parts = extras.ruby[row.id]?.components(separatedBy: "|") ?? []
        return parts.count == row.choices.count + 1 ? (parts[0], Array(parts.dropFirst())) : (row.question, row.choices)
    }

    /// The sentence of a grammar point with readings.
    public func sentence(_ entry: KnowledgeEntry) -> String {
        (extras.ruby[entry.id] ?? entry.formation).filter { !"{}|".contains($0) }
    }
}

public extension KnowledgeEntry {
    /// Grammar meanings read `「へ」 — Hướng di chuyển. Nghĩa của câu là “Tôi đi về phía ga”`.
    var grammarNote: (use: String, sentence: String) {
        let parts = (senses.first?.meaning ?? "").components(separatedBy: " Nghĩa của câu là “")
        return (parts[0].replacingOccurrences(of: "^「[^」]*」 — ", with: "", options: .regularExpression)
                    .replacingOccurrences(of: #"\.$"#, with: "", options: .regularExpression),
                parts.count > 1 ? parts[1].replacingOccurrences(of: #"”\.?$"#, with: "", options: .regularExpression) : "")
    }
}

/// Same rules as mini-test.ts on the web; course-cases.json checks the typed answers of both.
public struct MiniQuestion: Sendable {
    public struct Pair: Sendable {
        public let entry: KnowledgeEntry
        public let picture: String?
    }

    public static let pass = 8

    public let kind: CourseSlot.Kind
    public let ask: String
    public let why: String
    /// What to learn again after a miss.
    public let review: [String]
    public var entry: KnowledgeEntry?
    public var pairs: [Pair] = []
    /// The pair each row on the right belongs to.
    public var right: [Int] = []
    public var before = ""
    public var after = ""
    public var meaning = ""
    /// Listening id.
    public var clip = ""
    public var prompt = ""
    /// Choices, or the pieces of a sentence.
    public var options: [String] = []
    public var answer = ""

    public func isRight(_ input: String) -> Bool {
        switch kind {
        case .words, .pictures: false
        case .type: entry?.readings.contains { Self.typed($0) == Self.typed(input) } ?? false
        default: Ruby.plain(input) == Ruby.plain(answer)
        }
    }

    /// One spelling for hiragana, katakana and romaji. づ and ず, ぢ and じ sound the same, so typing either is fine.
    private static func typed(_ input: String) -> String {
        Ruby.hiragana(kanaFromRomaji(ExerciseQuestion.answerKey(input))).filter { !$0.isWhitespace }
            .replacingOccurrences(of: "づ", with: "ず").replacingOccurrences(of: "ぢ", with: "じ")
    }

    private static func make(_ slot: CourseSlot, _ sources: MiniSources, _ random: inout some RandomNumberGenerator) -> MiniQuestion? {
        if slot.k == .words || slot.k == .pictures {
            let ids = slot.ids ?? []
            let pairs = ids.compactMap { id -> Pair? in
                let picture = sources.extras.pictures[id]
                return slot.k == .words || picture != nil ? sources.entries[id].map { Pair(entry: $0, picture: picture) } : nil
            }
            guard pairs.count >= 3 else { return nil }
            return MiniQuestion(kind: slot.k, ask: slot.k == .words ? "Nối từ với nghĩa" : "Nối hình với từ",
                                why: "Các từ này đều nằm trong phần Từ vựng của bài.", review: ids,
                                pairs: pairs, right: pairs.indices.shuffled(using: &random))
        }
        guard let id = slot.id else { return nil }
        if slot.k == .listen {
            guard let row = sources.listening[id] else { return nil }
            let (prompt, options) = sources.listeningText(row)
            return MiniQuestion(kind: .listen, ask: "Nghe rồi chọn", why: row.explanation, review: [], clip: id, prompt: prompt,
                                options: options.shuffled(using: &random), answer: row.answer)
        }
        guard let entry = sources.entries[id] else { return nil }
        if slot.k == .reading || slot.k == .type {
            guard let answer = entry.readings.first else { return nil }
            let why = "\(entry.text) đọc là \(answer)."
            if slot.k == .type { return MiniQuestion(kind: .type, ask: "Gõ cách đọc", why: why, review: [id], entry: entry, answer: answer) }
            guard let options = slot.o, let first = options.first else { return nil }
            return MiniQuestion(kind: .reading, ask: "Phần gạch chân đọc thế nào?", why: why, review: [id], entry: entry,
                                options: options.shuffled(using: &random), answer: first)
        }
        guard let markup = sources.extras.ruby[id] else { return nil }
        let note = entry.grammarNote
        let why = "\(entry.text): \(note.use)."
        if slot.k == .order {
            let pieces = markup.filter { !"{}".contains($0) }.components(separatedBy: "|")
            var mixed = pieces.shuffled(using: &random)
            // A shuffle can land on the answer itself.
            if mixed == pieces { mixed = Array(pieces.dropFirst()) + pieces.prefix(1) }
            return MiniQuestion(kind: .order, ask: "Xếp thành câu", why: why, review: [id], entry: entry, meaning: note.sentence,
                                options: mixed, answer: pieces.joined())
        }
        let parts = markup.filter { $0 != "|" }.components(separatedBy: CharacterSet(charactersIn: "{}"))
        guard parts.count == 3 else { return nil }
        return MiniQuestion(kind: .blank, ask: "Điền chỗ trống", why: why, review: [id], entry: entry, before: parts[0], after: parts[2],
                            meaning: note.sentence, options: ([parts[1]] + (slot.o ?? [])).shuffled(using: &random), answer: parts[1])
    }

    /// Draws one question for each place, without asking about the same item twice.
    public static func test(_ lesson: CourseLesson, _ sources: MiniSources, using random: inout some RandomNumberGenerator) -> [MiniQuestion]? {
        guard let slots = lesson.test, !slots.isEmpty else { return nil }
        var used: Set<String> = []
        var questions: [MiniQuestion] = []
        for slot in slots {
            let ready = slot.compactMap { make($0, sources, &random) }
            let fresh = ready.filter { !$0.pairs.isEmpty || used.isDisjoint(with: $0.review) }
            // Fewer questions than the content planned would change what a stamp is worth.
            guard let picked = (fresh.isEmpty ? ready : fresh).randomElement(using: &random) else { return nil }
            if picked.pairs.isEmpty { used.formUnion(picked.review) }
            questions.append(picked)
        }
        return questions
    }

    public static func test(_ lesson: CourseLesson, _ sources: MiniSources) -> [MiniQuestion]? {
        var random = SystemRandomNumberGenerator()
        return test(lesson, sources, using: &random)
    }
}
