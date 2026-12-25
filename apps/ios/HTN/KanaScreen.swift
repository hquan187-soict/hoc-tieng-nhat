import HTNCore
import SwiftUI

/// The same letters as `groups` in apps/web/src/Kana.tsx.
private let groups: [(name: String, rows: [String])] = [
    ("Âm cơ bản", ["a i u e o", "ka ki ku ke ko", "sa shi su se so", "ta chi tsu te to", "na ni nu ne no", "ha hi fu he ho",
                   "ma mi mu me mo", "ya - yu - yo", "ra ri ru re ro", "wa - - - wo", "n'"]),
    ("Âm đục", ["ga gi gu ge go", "za ji zu ze zo", "da di du de do", "ba bi bu be bo", "pa pi pu pe po"]),
    ("Âm ghép", ["kya kyu kyo", "sha shu sho", "cha chu cho", "nya nyu nyo", "hya hyu hyo", "mya myu myo", "rya ryu ryo",
                 "gya gyu gyo", "ja ju jo", "bya byu byo", "pya pyu pyo"]),
]

private func katakana(_ text: String) -> String { text.applyingTransform(.hiraganaToKatakana, reverse: false) ?? text }
private func sound(_ romaji: String) -> String { ["n'": "n", "di": "ji", "du": "zu", "wo": "o"][romaji] ?? romaji }
// ぢ, づ and を sound like another letter, so a question by ear could have two right answers.
private let askable = groups.map { $0.rows.flatMap { $0.split(separator: " ").map(String.init) }.filter { !["-", "di", "du", "wo"].contains($0) } }

struct KanaScreen: View {
    @StateObject private var audio = LessonAudio()
    @State private var kata = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Bấm vào chữ để nghe. Đọc được bảng này thì các bài sau nhẹ hơn nhiều. Bảng chữ không tính vào tiến độ.").foregroundStyle(Paper.muted)
                Picker("Loại chữ", selection: $kata) {
                    Text("Hiragana").tag(false)
                    Text("Katakana").tag(true)
                }.pickerStyle(.segmented)
                if audio.failed { Text(audio.status) }
                KanaQuiz(show: show, say: say).id(kata)
                ForEach(groups, id: \.name) { group in
                    Text(group.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    VStack(spacing: 6) {
                        ForEach(group.rows, id: \.self) { row in
                            let letters = row.split(separator: " ").map(String.init)
                            HStack(spacing: 6) {
                                ForEach(0..<(group.rows[0].split(separator: " ").count), id: \.self) { index in
                                    if letters.indices.contains(index), letters[index] != "-" { letter(letters[index]) }
                                    else { Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
                                }
                            }
                        }
                    }
                }
            }.padding(16)
        }.foregroundStyle(Paper.text).studySurface().navigationTitle("Bảng chữ").navigationBarTitleDisplayMode(.inline)
            .task { await audio.prepare() }
            .onDisappear { audio.close() }
    }

    private func letter(_ romaji: String) -> some View {
        Button { say(romaji) } label: {
            VStack(spacing: 0) {
                Text(show(romaji)).font(.title2.bold()).minimumScaleFactor(0.5).lineLimit(1)
                Text(sound(romaji)).font(.caption).foregroundStyle(Paper.muted)
            }.frame(maxWidth: .infinity, minHeight: 54).paperCard(line: Paper.thin).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton)
            .accessibilityLabel("Nghe \(show(romaji)), \(sound(romaji))")
    }

    private func show(_ romaji: String) -> String {
        let kana = kanaFromRomaji(romaji)
        return kata ? katakana(kana) : kana
    }

    /// The voice reads a lone は as "wa", but never a lone ハ.
    private func say(_ romaji: String) {
        Task { await audio.pronounce(katakana(kanaFromRomaji(romaji)), store: nil) }
    }
}

private struct KanaQuiz: View {
    private struct Question { let answer: String, options: [String], byEar: Bool }

    let show: (String) -> String
    let say: (String) -> Void
    @State private var group = 0
    @State private var item: Question?
    @State private var picked: String?
    @State private var score = (right: 0, total: 0)

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let item {
                Picker("Nhóm chữ", selection: $group) {
                    ForEach(groups.indices, id: \.self) { Text(groups[$0].name).tag($0) }
                }.pickerStyle(.segmented).onChange(of: group) { _, _ in next() }
                HStack(spacing: 14) {
                    if item.byEar {
                        Button { say(item.answer) } label: { ArtIcon("speaker", size: 28).frame(width: 60, height: 60)
                            .overlay(Circle().strokeBorder(Paper.line, lineWidth: 2)).contentShape(Circle()) }
                            .buttonStyle(.plain).accessibilityLabel("Nghe lại")
                    } else { Text(show(item.answer)).font(.system(size: 50, weight: .bold, design: .rounded)) }
                    Text(item.byEar ? "Bạn nghe thấy chữ nào?" : "Chữ này đọc thế nào?").font(.headline)
                    Spacer(minLength: 0)
                    Text("Đúng \(score.right)/\(score.total)").font(.subheadline.bold())
                }.frame(minHeight: 66)
                HStack(spacing: 8) {
                    ForEach(item.options, id: \.self) { option in
                        Button(item.byEar ? show(option) : sound(option)) { answer(option, item) }
                            .buttonStyle(AnswerStyle(mark: picked == nil ? .none : option == item.answer ? .good : option == picked ? .miss : .none))
                            .disabled(picked != nil)
                    }
                }
                if let picked {
                    Text(picked == item.answer ? "Đúng rồi." : "Chưa đúng.").bold() + Text(" \(show(item.answer)) đọc là \(sound(item.answer)).")
                    Button("Chữ tiếp") { next() }.buttonStyle(ActionStyle())
                }
            } else {
                Text("Đố chữ").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Text("Nghe rồi chọn chữ, hoặc nhìn chữ rồi chọn cách đọc.")
                Button("Bắt đầu đố") { next() }.buttonStyle(ActionStyle())
            }
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).paperCard()
    }

    private func next() {
        let options = askable[group].filter { $0 != item?.answer }.shuffled().prefix(4)
        let question = Question(answer: options.randomElement()!, options: Array(options), byEar: .random())
        picked = nil
        item = question
        if question.byEar { say(question.answer) }
    }

    private func answer(_ option: String, _ item: Question) {
        picked = option
        score = (score.right + (option == item.answer ? 1 : 0), score.total + 1)
        if !item.byEar { say(item.answer) }
    }
}
