import AVFoundation
import HTNCore
import SwiftUI
import UIKit

private extension SyncReviewEvent.Outcome {
    var title: String {
        switch self {
        case .correctIndependent: "Đúng độc lập"
        case .correctAssisted: "Có trợ giúp"
        case .incorrect: "Chưa đúng"
        case .skipped: "Đã bỏ qua"
        case .ungradable: "Chưa chấm"
        }
    }
}

private extension ExerciseQuestion.Kind {
    var title: String {
        switch self {
        case .jpVN: "Nhật → Việt"
        case .vnJP: "Việt → Nhật"
        case .kana: "Đọc kana"
        case .listening: "Nghe và chọn"
        case .dictation: "Nghe và viết"
        case .cloze: "Điền chỗ trống"
        case .conjugation: "Chia động từ"
        case .pair: "Phân biệt"
        case .reorder: "Xếp từ"
        case .correction: "Sửa lỗi"
        case .context: "Áp dụng ngữ cảnh"
        }
    }
}

struct ExerciseLibrary: View {
    let pack: KnowledgePack?
    @ObservedObject var model: OfflineModel
    let level: String
    @State private var kind: ExerciseQuestion.Kind?

    var body: some View {
        Section("Bài tập") {
            let units = Set((pack?.entries ?? []).filter { $0.level == level }.flatMap { $0.senses.map(\.unitId) })
            let questions = (pack?.exercises() ?? []).filter { units.contains($0.question.unitId) }
            if questions.isEmpty && pack != nil { Text("Chưa có câu hỏi được phát hành.") }
            else {
                if !questions.isEmpty {
                    let kinds = ExerciseQuestion.Kind.allCases.filter { kind in questions.contains { $0.question.kind == kind } }
                    Picker("Dạng câu luyện", selection: $kind) {
                        Text("Tất cả dạng").tag(Optional<ExerciseQuestion.Kind>.none)
                        ForEach(kinds, id: \.self) { Text($0.title).tag(Optional($0)) }
                    }
                    NavigationLink("Bắt đầu luyện") {
                        let selection = kind.map { selected in questions.filter { $0.question.kind == selected } } ?? questions
                        ExerciseSession(questions: selection.isEmpty ? questions : selection, exam: false, model: model, record: recorder())
                    }
                } else {
                    Text("Fixture E08 · Phiên nghe thử")
                }
                NavigationLink("Làm đề luyện") {
                    #if DEBUG && targetEnvironment(simulator)
                    if model.useFixtureExam, pack == nil, let store = model.content {
                        ListeningSection(store: store, level: level, model: model, record: recorder())
                    } else {
                        ExerciseSession(questions: questions, exam: true, model: model, record: recorder())
                    }
                    #else
                    ExerciseSession(questions: questions, exam: true, model: model, record: recorder())
                    #endif
                }
            }
        }
        Section("Lịch sử bài tập") {
            if history.isEmpty { Text("Chưa có câu đã làm.") }
            ForEach(history) { row in
                NavigationLink {
                    ExerciseReview(attempt: row, content: model.content, owner: model.owner)
                } label: {
                    VStack(alignment: .leading) {
                        Text(row.outcome.title + " · Bản \(row.version)")
                        if !row.status.isEmpty { Text(row.status).foregroundStyle(.secondary) }
                    }
                }
            }
        }
    }

    private func recorder() -> ExerciseRecorder {
        let scope = model.session
        return { draft, choice in
            guard let scope else { throw SyncStoreError.inactiveSession }
            try await model.saveExercise(draft, choice: choice, scope: scope)
        }
    }

    private var history: [Attempt] {
        guard let rows = model.reviews else { return [] }
        let invalidated = Set(rows.journal.compactMap { entry in
            entry.change.type == "review.invalidated" ? entry.change.targetEventId?.lowercased() : nil
        })
        var attempts: [String: Attempt] = [:]
        // Also covers the gap between push acknowledgement and journal pull.
        for (id, choice) in rows.examChoices ?? [:] where choice.eventID == id {
            attempts[id] = Attempt(id: id, version: choice.version, revision: choice.revision,
                occurredAt: choice.occurredAt, outcome: choice.outcome, status: "Trên máy", choice: choice)
        }
        func add(_ event: SyncReviewEvent, _ status: String) {
            guard let revision = event.questionRevisionId, revision.hasPrefix("p06-") else { return }
            let id = event.eventId.lowercased()
            let choice = rows.examChoices?[id]
            attempts[id] = Attempt(id: id, version: event.contentVersion, revision: revision,
                occurredAt: event.occurredAt, outcome: event.outcome, status: status,
                choice: choice?.matches(event) == true ? choice : nil)
        }
        for item in rows.pending {
            add(item.event, item.rejection == nil ? "Chờ đồng bộ" : "Máy chủ từ chối")
        }
        for entry in rows.journal {
            if let event = entry.change.event {
                add(event, invalidated.contains(event.eventId.lowercased()) ? "Đã vô hiệu" : "")
            }
        }
        return attempts.values.sorted { $0.occurredAt > $1.occurredAt }
    }
}

private typealias ExerciseRecorder = (SyncReviewEvent, LocalExamChoice?) async throws -> Void

private struct Attempt: Identifiable {
    let id: String
    let version: Int
    let revision: String
    let occurredAt: String
    let outcome: SyncReviewEvent.Outcome
    let status: String
    let choice: LocalExamChoice?
}

private struct ExerciseReview: View {
    let attempt: Attempt
    let content: ContentPackStore?
    let owner: OwnerSession?
    @State private var item: Exercise?
    @State private var invalid = false
    @State private var loading = true

    var body: some View {
        List {
            Text("Bản \(attempt.version) · \(attempt.revision)")
            if invalid || attempt.status == "Đã vô hiệu" {
                Text("Đã vô hiệu. Lượt này được giữ trong lịch sử và loại khỏi đánh giá.")
            }
            if let item {
                Text(item.prompt)
                let answer = attempt.choice?.answer(in: item)
                if item.isTextChoice && attempt.outcome != .skipped && answer == nil {
                    Text("Không có lựa chọn đã xác minh cho lượt này trên máy.")
                }
                ExerciseFeedback(exercise: item, outcome: attempt.outcome, answer: answer ?? "")
            } else {
                Text(loading ? "Đang tải câu hỏi…" : owner == nil ? "Đăng nhập để tải câu hỏi đúng phiên bản." : "Chưa tải được câu hỏi đúng phiên bản.")
            }
        }.studySurface()
        .navigationTitle("Xem lại câu đã làm")
        .task {
            let local = try? await content?.archived(version: attempt.version)
            let pack: KnowledgePack?
            if let local { pack = local }
            else if let owner { pack = try? await ContentPackClient(origin: htnAPIOrigin).archived(version: attempt.version, owner: owner) }
            else { pack = nil }
            item = pack?.exercises(includeInvalid: true).first { $0.id == attempt.revision }
            invalid = pack?.invalidQuestionRevisions?.contains(attempt.revision) == true
            loading = false
        }
    }
}

private struct ExerciseResult {
    let exercise: Exercise
    let outcome: SyncReviewEvent.Outcome
    let answer: String
}

#if DEBUG && targetEnvironment(simulator)
// Only the content source is synthetic. Submission, scoring and persistence use the normal exam session.
private struct ListeningSection: View {
    let store: ContentPackStore
    let level: String
    let model: OfflineModel
    let record: ExerciseRecorder
    @State private var questions: [Exercise]?
    @State private var loadError = ""

    var body: some View {
        if let questions {
            ExerciseSession(questions: questions, exam: true, model: model, record: record)
        } else if !loadError.isEmpty {
            Text(loadError)
        } else {
            ProgressView().task {
                do {
                    questions = try await store.listeningExamFixture(setID: "p14-fixture-e08", level: level)
                } catch ContentPackError.noPack {
                    loadError = "Thiếu tệp nghe của bản hiện tại."
                } catch { loadError = "Không mở được đề nghe ở cấp này." }
            }
        }
    }
}
#endif

private struct ExerciseSession: View {
    let questions: [Exercise]
    let exam: Bool
    @ObservedObject var model: OfflineModel
    let record: ExerciseRecorder
    @State private var results: [ExerciseResult] = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            if results.count < questions.count {
                let exercise = questions[results.count]
                Section("Câu \(results.count + 1) / \(questions.count) · Bản \(exercise.version)") {
                    ExerciseForm(exercise: exercise, exam: exam, record: record,
                                 combo: results.reversed().prefix { $0.outcome == .correctIndependent || $0.outcome == .correctAssisted }.count) { results.append($0) }
                        .id(exercise.id)
                        .listRowBackground(ReviewSurface())
                }
            } else {
                let invalid = (model.reviews?.invalidatedExerciseRevisions ?? [])
                    .union(model.pack?.invalidQuestionRevisions ?? [])
                let scored = results.filter { !invalid.contains($0.exercise.id) }
                Section("Kết quả phiên") {
                    Text("🔥 \(DailyProgress(model.projection).streak) ngày").bold()
                    ForEach([SyncReviewEvent.Outcome.correctIndependent, .correctAssisted, .incorrect, .ungradable], id: \.self) { outcome in
                        Text("\(outcome.title) \(scored.filter { $0.outcome == outcome }.count)")
                    }
                    let skipped = scored.filter { $0.outcome == .skipped }.count
                    if skipped > 0 { Text("Đã bỏ qua \(skipped)") }
                    ForEach(results, id: \.exercise.id) { result in
                        DisclosureGroup(result.exercise.prompt + (invalid.contains(result.exercise.id) ? " · Đã vô hiệu" : "")) {
                            ExerciseFeedback(exercise: result.exercise, outcome: result.outcome, answer: result.answer)
                        }
                    }
                    Button("Về Bài tập") { dismiss() }
                }.task { await model.finishStudy() }
            }
        }.studySurface()
        .overlay { if results.count == questions.count { Celebration(message: nil) } }
        .navigationTitle(exam ? "Làm đề luyện" : "Luyện tập")
    }
}

private struct ExerciseFeedback: View {
    let exercise: Exercise
    let outcome: SyncReviewEvent.Outcome
    let answer: String
    var body: some View {
        Text(outcome.title).font(.headline)
        if !answer.isEmpty { Text("Câu trả lời của bạn: \(answer)") }
        if let recording = exercise.recording {
            Text(recording.transcript)
            Text("Đáp án mẫu")
        } else { Text("Đáp án đã duyệt") }
        if exercise.question.kind == .jpVN || exercise.question.kind == .listening {
            Text(exercise.question.answers.joined(separator: " / "))
        } else {
            JapaneseText([JapaneseSegment(exercise.question.answers.joined(separator: " / "))], furigana: false)
        }
        Text(exercise.question.explanation)
    }
}

private struct ExerciseForm: View {
    let exercise: Exercise
    let exam: Bool
    let record: ExerciseRecorder
    let combo: Int
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var flash = false
    let next: (ExerciseResult) -> Void

    @State private var text = ""
    @State private var composing = false
    @State private var romaji = false
    @State private var hint = 0
    @State private var order: [Int] = []
    @State private var near = false
    @State private var busy = false
    @State private var message = ""
    @State private var feedback: ExerciseResult?
    @State private var pending: (SyncReviewEvent, ExerciseResult)?
    @State private var opened = Date()
    @State private var speaker = AVSpeechSynthesizer()

    private var question: ExerciseQuestion { exercise.question }
    private var answer: String {
        if let tokens = question.tokens { return order.map { tokens[$0] }.joined(separator: " ") }
        return romaji ? kanaFromRomaji(text) : text
    }
    private var answerLabel: String { question.kind == .jpVN ? "Câu trả lời tiếng Việt" : "Câu trả lời tiếng Nhật" }
    private var canSubmit: Bool {
        pending != nil || (!composing && !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            (question.tokens == nil || order.count == question.tokens?.count))
    }

    var body: some View {
        Text(exercise.prompt)
        if let feedback {
            let correct = feedback.outcome == .correctIndependent || feedback.outcome == .correctAssisted
            if correct { Text("⚡ Combo \(combo + 1)").bold() }
            ExerciseFeedback(exercise: exercise, outcome: feedback.outcome, answer: feedback.answer)
                .background(correct && !flash ? Color.green.opacity(0.25) : .clear)
                .offset(x: !reduce && !flash && feedback.outcome == .incorrect ? 10 : 0)
                .onAppear { withAnimation(reduce ? .easeOut : .spring(duration: 0.5, bounce: 0.65)) { flash = true } }
            Button("Tiếp tục") { next(feedback) }.buttonStyle(ActionStyle())
        } else {
            if let recording = exercise.recording {
                ExerciseRecordingView(recording)
            } else if let audio = question.audio {
                Button("Nghe tiếng Nhật") {
                    guard let voice = AVSpeechSynthesisVoice.speechVoices().first(where: { $0.language.hasPrefix("ja") }) else {
                        message = "Thiết bị chưa có giọng tiếng Nhật."; return
                    }
                    speaker.stopSpeaking(at: .immediate)
                    let utterance = AVSpeechUtterance(string: audio)
                    utterance.voice = voice
                    speaker.speak(utterance)
                }
            }
            if exercise.recording != nil || question.audio != nil {
                Button("Bỏ qua câu nghe") { submit(.ungradable, skipping: true) }
                    .disabled(busy || pending != nil)
            }
            Group {
                if let choices = question.choices {
                    Picker("Chọn câu trả lời", selection: $text) {
                        Text("Chưa chọn").tag("")
                        ForEach(choices, id: \.self) { Text($0).tag($0) }
                    }
                } else if let tokens = question.tokens {
                    JapaneseText([JapaneseSegment(answer.isEmpty ? "＿＿" : answer)], furigana: false)
                    ForEach(tokens.indices, id: \.self) { index in
                        Button(tokens[index]) { order.append(index) }.disabled(order.contains(index))
                    }
                    Button("Bỏ từ cuối") { _ = order.popLast() }.disabled(order.isEmpty)
                } else {
                    Text(answerLabel)
                    CompositionField(text: $text, composing: $composing, label: answerLabel) { submit() }
                        .padding(.horizontal).frame(minHeight: 44).overlay(Capsule().stroke(.secondary))
                        .onChange(of: text) { near = false }
                    if question.kind != .jpVN { Toggle("Đổi romaji sang kana", isOn: $romaji) }
                    if romaji && !text.isEmpty {
                        JapaneseText([JapaneseSegment(answer)], furigana: false)
                    }
                }
                if !exam {
                    Button(hint == 0 ? "Mở gợi ý" : "Xem gợi ý tiếp") { hint += 1 }.disabled(hint == 2)
                    if hint > 0 { Text(question.hints[hint - 1]) }
                }
            }
            .disabled(busy || pending != nil)
            if near && pending == nil {
                Text("Câu gần với đáp án đã duyệt. Bạn có thể sửa câu trả lời hoặc xác nhận kết quả.")
                Button("Giữ biến thể, chưa chấm") { submit(.ungradable) }
                Button("Ghi là chưa đúng") { submit(.incorrect) }
            }
            Button(pending == nil ? "Nộp" : "Thử lưu lại") { submit() }
                .buttonStyle(ActionStyle())
                .disabled(busy || !canSubmit)
            if exam && exercise.isTextChoice {
                Button("Bỏ qua câu") { submit(.skipped, skipping: true) }
                    .buttonStyle(.bordered)
                    .disabled(busy || pending != nil)
            }
            if !message.isEmpty { Text(message) }
        }
    }

    private func submit(_ confirmed: SyncReviewEvent.Outcome? = nil, skipping: Bool = false) {
        guard !busy, feedback == nil, !composing, canSubmit || skipping else { return }
        if pending == nil {
            let raw = skipping ? "" : answer
            let calculated = exercise.grade(raw, hints: hint)
            let almost = !skipping && calculated == .incorrect && question.choices == nil &&
                question.tokens == nil && exercise.isNearAnswer(raw)
            if almost && !exam && confirmed == nil { near = true; return }
            let outcome = confirmed ?? (exam && almost ? .ungradable : calculated)
            let time = Date()
            let result = ExerciseResult(exercise: exercise, outcome: outcome, answer: raw)
            let draft = SyncReviewEvent(eventId: UUID().uuidString.lowercased(), memoryUnitId: question.unitId,
                occurredAt: time.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
                schedulerConfigId: MemoryEngine.defaultConfigId, contentVersion: exercise.version, outcome: outcome,
                rating: exercise.rating(for: outcome), hintLevel: hint,
                responseTimeMs: min(Int(Int32.max), max(0, Int(time.timeIntervalSince(opened) * 1000))),
                mode: question.mode, questionRevisionId: exercise.id)
            pending = (draft, result)
        }
        guard let (event, result) = pending else { return }
        busy = true
        message = ""
        Task {
            defer { busy = false }
            do {
                let choice = exam && exercise.isTextChoice
                    ? try LocalExamChoice(event: event, exercise: exercise, answer: result.answer) : nil
                try await record(event, choice)
                if !exam && result.outcome != .ungradable {
                    UINotificationFeedbackGenerator().notificationOccurred(result.outcome == .incorrect ? .error : .success)
                }
                feedback = result
                if exam { next(result) }
            } catch {
                message = "Chưa lưu được. Câu trả lời vẫn ở đây. Hãy thử lưu lại."
            }
        }
    }
}

private struct CompositionField: UIViewRepresentable {
    @Binding var text: String
    @Binding var composing: Bool
    let label: String
    let submit: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.borderStyle = .none
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.returnKeyType = .go
        field.accessibilityLabel = label
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.parent = self
        if field.markedTextRange == nil && field.text != text { field.text = text }
    }

    final class Coordinator: NSObject, UITextFieldDelegate {
        var parent: CompositionField
        private var compositionEnded: TimeInterval = -.infinity
        init(_ parent: CompositionField) { self.parent = parent }

        @objc func changed(_ field: UITextField) {
            let marked = field.markedTextRange != nil
            if parent.composing && !marked { compositionEnded = ProcessInfo.processInfo.systemUptime }
            parent.composing = marked
            if !marked {
                let text = String((field.text ?? "").prefix(500))
                if field.text != text { field.text = text }
                parent.text = text
            }
        }

        func textFieldShouldReturn(_ field: UITextField) -> Bool {
            guard field.markedTextRange == nil, !parent.composing,
                  ProcessInfo.processInfo.systemUptime - compositionEnded >= 0.05 else { return false }
            parent.submit()
            return false
        }
    }
}
