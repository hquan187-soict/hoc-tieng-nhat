import Foundation

public struct ExerciseQuestion: Codable, Sendable {
    public enum Kind: String, Codable, CaseIterable, Sendable {
        case jpVN = "jp-vn", vnJP = "vn-jp"
        case kana, listening, dictation, cloze, conjugation, pair, reorder, correction, context
    }
    enum Template: String, Codable, Sendable {
        case recall, politeNegative = "polite-negative"
    }

    public let id: String
    public let unitId: String
    public let kind: Kind
    public let prompt: String
    public let answers: [String]
    public let explanation: String
    public let hints: [String]
    public let choices: [String]?
    public let tokens: [String]?
    public let audio: String?
    let template: Template?

    public var mode: SyncReviewEvent.Mode { [.listening, .pair, .context].contains(kind) ? .recognition : .recall }

    static func answerKey(_ input: String) -> String {
        input.precomposedStringWithCompatibilityMapping.lowercased()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    func isValid(for entry: KnowledgeEntry) -> Bool {
        func text(_ input: String) -> Bool {
            !Self.answerKey(input).isEmpty && input.utf16.count <= 500
        }
        guard id.range(of: #"^[a-z0-9][a-z0-9-]{0,63}$"#, options: .regularExpression) != nil,
              entry.senses.contains(where: { $0.unitId == unitId }),
              text(prompt), text(explanation), (1...8).contains(answers.count),
              answers.allSatisfy(text), Set(answers.map(Self.answerKey)).count == answers.count,
              hints.count == 2, hints.allSatisfy(text) else { return false }
        if let choices {
            let variants = Set(choices.map(Self.answerKey))
            guard mode == .recognition, (2...8).contains(choices.count), choices.allSatisfy(text),
                  variants.count == choices.count, answers.allSatisfy({ variants.contains(Self.answerKey($0)) })
            else { return false }
        } else if mode == .recognition { return false }
        if let tokens {
            guard kind == .reorder, (2...12).contains(tokens.count), tokens.allSatisfy(text),
                  tokens.allSatisfy({ !$0.contains(where: \.isWhitespace) }),
                  answers.allSatisfy({ $0.components(separatedBy: " ").sorted() == tokens.sorted() })
            else { return false }
        } else if kind == .reorder { return false }
        if [.listening, .dictation].contains(kind) {
            guard let audio, text(audio) else { return false }
        } else if audio != nil { return false }
        switch template {
        case .recall: return kind == .vnJP && answers.first == entry.text
        case .politeNegative: return kind == .conjugation && entry.text.hasSuffix("ます") && answers.first == entry.text.dropLast(2) + "ません"
        case nil: return true
        }
    }
}

public struct Exercise: Identifiable, Sendable {
    public let question: ExerciseQuestion
    public let version: Int
    public let prompt: String
    public struct Recording: Sendable {
        public let key, revisionID, trackID, sha256, credit, license, transcript: String
        let wav: Data
    }

    public internal(set) var recording: Recording?
    public var id: String { recording?.revisionID ?? "p06-\(version)-\(question.id)" }

    public func grade(_ answer: String, hints: Int) -> SyncReviewEvent.Outcome {
        let key = ExerciseQuestion.answerKey(answer)
        guard question.answers.contains(where: { ExerciseQuestion.answerKey($0) == key }) else { return .incorrect }
        return hints > 0 ? .correctAssisted : .correctIndependent
    }

    public func isNearAnswer(_ answer: String) -> Bool {
        let typed = Array(ExerciseQuestion.answerKey(answer).unicodeScalars)
        guard typed.count >= 3 else { return false }
        return question.answers.contains { input in
            let expected = Array(ExerciseQuestion.answerKey(input).unicodeScalars)
            guard abs(typed.count - expected.count) <= 1 else { return false }
            let prefix = zip(typed, expected).prefix { $0 == $1 }.count
            guard typed != expected else { return false }
            let tail = typed.dropFirst(prefix)
            let reference = expected.dropFirst(prefix)
            if tail.count > reference.count { return tail.dropFirst().elementsEqual(reference) }
            if tail.count < reference.count { return tail.elementsEqual(reference.dropFirst()) }
            return tail.dropFirst().elementsEqual(reference.dropFirst())
        }
    }

    public func rating(for outcome: SyncReviewEvent.Outcome) -> Int? {
        guard question.mode == .recall else { return nil }
        if outcome == .correctIndependent { return 3 }
        if outcome == .incorrect { return 1 }
        return nil
    }
}

extension KnowledgePack {
    // Self-assessment belongs to the sense, never to a multiple-choice revision.
    public func flashcards() -> [Exercise] {
        entries.flatMap { entry in
            entry.senses.map { sense in
                let question = ExerciseQuestion(id: "card:" + sense.unitId, unitId: sense.unitId, kind: .jpVN,
                    prompt: entry.text, answers: [sense.meaning], explanation: sense.meaning,
                    hints: [], choices: nil, tokens: nil, audio: nil, template: nil)
                return Exercise(question: question, version: version, prompt: entry.text)
            }
        }
    }

    public func exercises(includeInvalid: Bool = false) -> [Exercise] {
        entries.flatMap { entry in
            (entry.questions ?? []).compactMap { question in
                let prompt: String
                switch question.template {
                case .recall:
                    guard let sense = entry.senses.first(where: { $0.unitId == question.unitId }) else { return nil }
                    prompt = "Nhập từ tiếng Nhật cho “\(sense.meaning.lowercased())”."
                case .politeNegative: prompt = "Đổi \(entry.text) sang thể phủ định lịch sự."
                case nil: prompt = question.prompt
                }
                let exercise = Exercise(question: question, version: version, prompt: prompt)
                return includeInvalid || invalidQuestionRevisions?.contains(exercise.id) != true ? exercise : nil
            }
        }
    }
}

public func kanaFromRomaji(_ input: String) -> String {
    let rows = ["":"あいうえお", "k":"かきくけこ", "s":"さしすせそ", "t":"たちつてと", "n":"なにぬねの",
                "h":"はひふへほ", "m":"まみむめも", "r":"らりるれろ", "g":"がぎぐげご", "z":"ざじずぜぞ",
                "d":"だぢづでど", "b":"ばびぶべぼ", "p":"ぱぴぷぺぽ"]
    var keys = ["shi":"し", "chi":"ち", "tsu":"つ", "fu":"ふ", "ji":"じ", "ya":"や", "yu":"ゆ", "yo":"よ", "wa":"わ", "wo":"を"]
    for (prefix, row) in rows {
        for (vowel, kana) in zip("aiueo", row) { keys[prefix + String(vowel)] = String(kana) }
    }
    for (prefix, start) in ["ky":"き", "sh":"し", "ch":"ち", "ny":"に", "hy":"ひ", "my":"み",
                            "ry":"り", "gy":"ぎ", "j":"じ", "by":"び", "py":"ぴ"] {
        for (vowel, kana) in zip("auo", "ゃゅょ") { keys[prefix + String(vowel)] = start + String(kana) }
    }
    let pattern = keys.keys.sorted { $0.count > $1.count }.joined(separator: "|") + #"|n'|n(?=n)|n(?![aeiouy])|[a-z]"#
    var result = input.lowercased().replacingOccurrences(of: #"([bcdfghjkmprstz])\1"#, with: "っ$1", options: .regularExpression)
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return input }
    for match in regex.matches(in: result, range: NSRange(result.startIndex..., in: result)).reversed() {
        guard let range = Range(match.range, in: result) else { continue }
        let part = String(result[range])
        if let kana = keys[part] {
            result.replaceSubrange(range, with: kana)
        } else if part == "n" || part == "n'" {
            result.replaceSubrange(range, with: "ん")
        }
    }
    return result
}
