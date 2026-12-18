import Foundation

// Preserve punctuation and spaces exactly, including gaps skipped by the tokenizer.
for line in try JSONDecoder().decode([String].self, from: FileHandle.standardInput.readDataToEndOfFile()) {
    let full = line as NSString
    let tokenizer = CFStringTokenizerCreate(nil, line as CFString, CFRangeMake(0, full.length),
                                            kCFStringTokenizerUnitWord, Locale(identifier: "ja") as CFLocale)!
    var parts = [[String: String]]()
    var cursor = 0
    while !CFStringTokenizerAdvanceToNextToken(tokenizer).isEmpty {
        let range = CFStringTokenizerGetCurrentTokenRange(tokenizer)
        let word = full.substring(with: NSRange(location: range.location, length: range.length))
        guard word.range(of: "[一-龯]", options: .regularExpression) != nil,
              let latin = CFStringTokenizerCopyCurrentTokenAttribute(tokenizer, kCFStringTokenizerAttributeLatinTranscription) as? String,
              let kana = latin.applyingTransform(.latinToHiragana, reverse: false) else { continue }
        if range.location > cursor {
            parts.append(["text": full.substring(with: NSRange(location: cursor, length: range.location - cursor))])
        }
        parts.append(["text": word, "reading": kana])
        cursor = range.location + range.length
    }
    if cursor < full.length { parts.append(["text": full.substring(from: cursor)]) }
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    print(String(decoding: try encoder.encode(parts), as: UTF8.self))
}
