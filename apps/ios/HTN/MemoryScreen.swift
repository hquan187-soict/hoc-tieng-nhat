import HTNCore
import SwiftUI

/// A departure board: what is due now, what comes in the next seven days, and the words that keep slipping.
struct MemoryScreen: View {
    @ObservedObject var model: OfflineModel
    @ObservedObject var player: OfflinePlayer
    let open: (StudyStart) -> Void
    @StateObject private var audio = LessonAudio()
    @State private var part = NewItems.all
    @AppStorage("htn-study-level") private var level = "N5"
    private var line: String { model.study?.lesson?.level ?? "N5" }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    departures
                    notes
                    if let board = model.board, model.pack != nil {
                        week(board.week)
                        weak(board.weak)
                    }
                    links
                }.padding(16)
            }
            .foregroundStyle(Paper.text).studySurface()
            .navigationTitle("Ôn tập").navigationBarTitleDisplayMode(.inline)
            .task { await audio.prepare(store: model.audioStore) }
            .onDisappear { audio.close() }
        }
    }

    private func due(_ part: NewItems) -> Int { part.kind.map { model.board?.due[$0] ?? 0 } ?? model.board?.total ?? 0 }

    private var departures: some View {
        VStack(spacing: 0) {
            VStack(spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Đến hạn hôm nay").font(.title3.bold()).accessibilityAddTraits(.isHeader)
                    Spacer()
                }.padding(.bottom, 6)
                ForEach(Array([(NewItems.all, "Tất cả"), (.words, "Từ vựng"), (.kanji, "Kanji"), (.grammar, "Ngữ pháp")].enumerated()), id: \.offset) { index, row in
                    Button { part = row.0 } label: {
                        HStack(spacing: 12) {
                            Text(index == 0 ? "●" : "\(index)").font(.subheadline.bold()).foregroundStyle(Paper.onAction).frame(width: 28, height: 28)
                                .background(Paper.route(line).fill, in: RoundedRectangle(cornerRadius: 6))
                            Text(row.1).font(.headline)
                            Spacer(minLength: 4)
                            Text("\(due(row.0)) thẻ").font(.title3.bold()).monospacedDigit()
                            ArtIcon("check", size: 18).opacity(part == row.0 ? 1 : 0)
                        }.padding(.horizontal, 8).padding(.vertical, 8).frame(minHeight: 46)
                            .background(part == row.0 ? Color(rgb: 0x4B3F36) : .clear, in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityLabel("\(row.1), \(due(row.0)) thẻ")
                        .accessibilityAddTraits(part == row.0 ? [.isButton, .isSelected] : .isButton)
                }
            }.padding(14).foregroundStyle(Color(rgb: 0xFFE2A0)).background(Color(rgb: 0x241D1A))
            VStack { Spacer(minLength: 96); act }.padding(14).frame(maxWidth: .infinity)
                .background { Image("departure-" + line).resizable().scaledToFill().accessibilityHidden(true) }.clipped()
        }.clipShape(RoundedRectangle(cornerRadius: 20)).overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Paper.line, lineWidth: 3))
    }

    @ViewBuilder private var act: some View {
        let count = min(15, due(part))
        if let quick = model.quick, !quick.finished {
            Button("Tiếp tục phiên") { open(.resume) }.buttonStyle(ActionStyle())
        } else if count > 0 {
            Button("Ôn \(count) thẻ" + (part.kind.map { " " + ($0 == "vocabulary" ? "từ vựng" : $0 == "kanji" ? "kanji" : "ngữ pháp") } ?? "")) { open(.due(only: part)) }
                .buttonStyle(ActionStyle())
        } else if let lesson = model.study?.lesson {
            Button("\(model.study?.progress.learned.isEmpty == false ? "Học tiếp" : "Học") bài \(lesson.n)") { open(.lesson(lesson, .all)) }.buttonStyle(ActionStyle())
        } else if model.study == nil, let pack = model.pack, pack.entries.contains(where: { $0.level == level && !$0.senses.isEmpty }) {
            // Content without lessons has no other way to bring in new cards.
            Button("Ôn thẻ") { open(.due()) }.buttonStyle(ActionStyle())
        }
    }

    @ViewBuilder private var notes: some View {
        if let quick = model.quick, !quick.finished { Text("Đang làm dở, thẻ \(quick.position + 1)/\(quick.cards.count).") }
        else if model.pack == nil { Text("Tải học liệu ở tab Tôi để bắt đầu ôn.") }
        else if due(.all) == 0 { Text(model.study == nil && !model.nothingDue ? "Mỗi lượt tối đa 15 thẻ." : "Hôm nay đã hết thẻ đến hạn.") }
        else {
            if due(.all) > 15 { Text("Mỗi lượt tối đa 15 thẻ.") }
            if due(.all) > 5 { Button("Chỉ có ít thời gian: ôn 5 thẻ") { open(.due(limit: 5, only: part)) }.buttonStyle(PlainStyle()) }
        }
        if !model.studyStatus.isEmpty { Text(model.studyStatus).foregroundStyle(Paper.muted) }
    }

    private func day(_ index: Int) -> Date { Calendar.current.date(byAdding: .day, value: index + 1, to: .now) ?? .now }

    @ViewBuilder private func week(_ week: [Int]) -> some View {
        let most = max(1, week.max() ?? 0)
        let total = week.reduce(0, +)
        let vi = Locale(identifier: "vi")
        VStack(alignment: .leading, spacing: 8) {
            Text("Bảy ngày tới").font(.title2.bold()).accessibilityAddTraits(.isHeader)
            Text(total == 0 ? "Chưa có thẻ nào đến hạn."
                 : "\(total) thẻ, đông nhất là \(day(week.firstIndex(of: most) ?? 0).formatted(.dateTime.weekday(.wide).locale(vi)).lowercased()). Mỗi toa là một ngày.")
                .foregroundStyle(Paper.muted)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(week.indices, id: \.self) { index in
                    let name = index == 0 ? "Mai" : day(index).formatted(.dateTime.weekday(.abbreviated).locale(vi))
                    let shape = UnevenRoundedRectangle(topLeadingRadius: index == 0 ? 24 : 8, bottomLeadingRadius: 4, bottomTrailingRadius: 4, topTrailingRadius: 8)
                    VStack(spacing: 4) {
                        Text(name).font(.caption.bold()).foregroundStyle(index == 0 ? Paper.text : Paper.muted).lineLimit(1).minimumScaleFactor(0.7)
                        ZStack(alignment: .bottom) {
                            Paper.surface
                            Paper.route(line).fill.frame(height: 88 * CGFloat(week[index]) / CGFloat(most))
                        }.frame(height: 88)
                            .overlay { Text("\(week[index])").font(.headline).foregroundStyle(Paper.onAction).lineLimit(1).minimumScaleFactor(0.6)
                                .padding(.horizontal, 5).background(Color(rgb: 0xFFFDF7), in: RoundedRectangle(cornerRadius: 7)) }
                            .clipShape(shape).overlay { shape.strokeBorder(Paper.line, lineWidth: 2) }
                    }.frame(maxWidth: .infinity).accessibilityElement(children: .ignore).accessibilityLabel("\(name), \(week[index]) thẻ")
                }
            }.dynamicTypeSize(...DynamicTypeSize.xxLarge) // Seven cars share one line.
            Paper.line.frame(height: 3).padding(.top, -4)
        }
    }

    @ViewBuilder private func weak(_ rows: [ReviewBoard.Weak]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Từ hay quên").font(.title2.bold()).accessibilityAddTraits(.isHeader)
            if rows.isEmpty { Text("Từ nào quên từ hai lần trong 14 ngày sẽ hiện ở đây.").foregroundStyle(Paper.muted) }
            else {
                VStack(spacing: 0) {
                    ForEach(rows, id: \.id) { row in
                        if let entry = model.sources.entries[row.id] {
                            if row.id != rows.first?.id { Divider() }
                            WordRow(entry: entry, model: model, note: "quên \(row.missed) lần trong 14 ngày") { text in Task { await audio.pronounce(text, store: model.audioStore) } }
                        }
                    }
                }.padding(.horizontal, 12).paperCard(line: Paper.thin)
                if audio.failed { Text(audio.status) }
                Button("Ôn riêng \(rows.count) từ này") { open(.items(rows.map(\.id))) }.buttonStyle(PlainStyle())
            }
        }
    }

    private var links: some View {
        VStack(spacing: 0) {
            link("Luyện thêm", "Bài tập, bài nghe, đề luyện") { PracticeScreen(model: model, player: player) }
            Divider()
            link("Tra cứu", "Tìm từ, kanji, ngữ pháp") { LookupScreen(pack: model.pack) }
            let attention = (model.projection?.units ?? []).filter { $0.evidence.rehabilitation != nil }
            if !attention.isEmpty {
                Divider()
                link("Cần chú ý", "\(attention.count) mục") {
                    PaperList {
                        ForEach(attention, id: \.memoryUnitId) { unit in
                            NavigationLink { UnitScreen(unit: unit, model: model) } label: {
                                VStack(alignment: .leading) {
                                    UnitName(id: unit.memoryUnitId, model: model)
                                    Text(UnitScreen.advice(unit.evidence)).foregroundStyle(Paper.muted)
                                }
                            }
                        }
                    }.navigationTitle("Cần chú ý").navigationBarTitleDisplayMode(.inline)
                }
            }
            Divider()
            link("Lịch sử ôn", "Bảy ngày qua và từng mục") { HistoryScreen(model: model) }
        }.padding(.horizontal, 14).paperCard()
    }

    private func link(_ title: String, _ note: String, @ViewBuilder to screen: @escaping () -> some View) -> some View {
        NavigationLink { screen() } label: {
            HStack {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.headline)
                    Text(note).font(.subheadline).foregroundStyle(Paper.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.subheadline.bold()).foregroundStyle(Paper.muted)
            }.padding(.vertical, 10).frame(minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityElement(children: .ignore).accessibilityAddTraits(.isButton).accessibilityLabel(title).accessibilityValue(note)
    }
}

private struct HistoryScreen: View {
    @ObservedObject var model: OfflineModel
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        PaperList {
            Section {
                ForEach(Array((model.board?.history ?? []).enumerated()), id: \.offset) { index, day in
                    LabeledContent(index == 0 ? "Hôm nay" : index == 1 ? "Hôm qua" : HomeScreen.dayName(-index),
                                   value: day.cards > 0 ? "\(day.cards) thẻ, nhớ \(day.cards - day.missed)" : index > 0 ? "Nghỉ" : "Chưa ôn thẻ nào")
                }
            }
            if let owner = model.owner, let latest = latestReview {
                Section {
                    Button("Hoàn tác lượt ôn mới nhất") {
                        Task { await undo(latest, using: owner) }
                    }.disabled(busy || !model.online || model.connecting)
                    if !message.isEmpty { Text(message) }
                }
            }
            Section("Từng mục") {
                if model.projection?.units.isEmpty != false { Text("Chưa có lịch sử ôn. Học vài thẻ là có.") }
                ForEach(model.projection?.units ?? [], id: \.memoryUnitId) { unit in
                    NavigationLink { UnitScreen(unit: unit, model: model) } label: {
                        VStack(alignment: .leading) {
                            UnitName(id: unit.memoryUnitId, model: model)
                            if let card = unit.card { Text("Đến hạn \(date(card.dueMs))").foregroundStyle(Paper.muted) }
                        }
                    }
                }
            }
        }.navigationTitle("Lịch sử ôn").navigationBarTitleDisplayMode(.inline)
    }

    private var latestReview: String? {
        model.projection?.units.flatMap(\.history).filter { $0.applied && !$0.pending }.max {
            let left = $0.atMs ?? 0
            let right = $1.atMs ?? 0
            return left == right ? $0.eventId < $1.eventId : left < right
        }?.eventId
    }

    private func undo(_ eventId: String, using owner: OwnerSession) async {
        busy = true
        message = ""
        defer { busy = false }
        do { try await model.api.undoReview(eventId, using: owner); await model.synchronize() }
        catch { message = "Chưa cập nhật được. Lượt học trên máy vẫn được giữ." }
    }

}

private func date(_ milliseconds: Int64) -> String {
    Date(timeIntervalSince1970: Double(milliseconds) / 1000).formatted(date: .abbreviated, time: .shortened)
}

/// The unit's id is shown only when the pack no longer has the item.
private struct UnitName: View {
    let id: String
    @ObservedObject var model: OfflineModel
    var body: some View {
        if let item = model.names[id] {
            Text(item.text).font(.headline)
            Text(item.meaning)
        } else { Text(id) }
    }
}

private struct UnitScreen: View {
    let unit: MemoryProjection.Unit
    @ObservedObject var model: OfflineModel

    var body: some View {
        PaperList {
            Section("Lịch dự kiến") {
                ForEach(unit.preview.filter { MemoryEngine.primaryRatings.contains($0.rating) }, id: \.rating) { preview in
                    Text("\(label(preview.rating)) · \(date(preview.dueMs))")
                }
                DisclosureGroup("Xem bốn mức") {
                    ForEach(unit.preview, id: \.rating) { preview in
                        Text("\(label(preview.rating)) · \(date(preview.dueMs))")
                    }
                }
            }
            Section("Dấu hiệu cần luyện thêm") {
                Text("\(unit.evidence.incorrect) sai · \(unit.evidence.assisted) có gợi ý · \(unit.evidence.opportunities) lượt gọi nhớ")
                if let first = unit.evidence.confusions.first {
                    let other = model.names[first.memoryUnitId]
                    Text("So sánh với \(other.map { "\($0.text) (\($0.meaning))" } ?? first.memoryUnitId) · \(first.count) lần nhầm")
                } else if unit.evidence.rehabilitation != nil { Text(Self.advice(unit.evidence)) }
            }
            Section("Lịch sử") {
                ForEach(unit.history, id: \.eventId) { event in
                    Text(historyLabel(event))
                }
            }
        }
        .navigationTitle(model.names[unit.memoryUnitId]?.text ?? unit.memoryUnitId)
    }

    static func advice(_ evidence: MemoryProjection.Evidence) -> String {
        switch evidence.rehabilitation {
        case "compare": "So sánh hai mục đã nhầm."
        case "unaided_recall": "Thử nhớ lại trước khi mở gợi ý."
        default: "Ôn lại bằng một câu khác."
        }
    }

    private func historyLabel(_ event: MemoryProjection.History) -> String {
        let state: String
        if event.atMs == nil { state = "Chờ xử lý lệch giờ" }
        else if event.invalidated != nil { state = "Đã vô hiệu" }
        else if event.applied { state = "Đã tính lịch" }
        else { state = "Ngoài lịch gọi nhớ" }
        return state + (event.pending ? " · Chờ đồng bộ" : "")
    }

    private func label(_ rating: Int) -> String {
        switch rating {
        case 1: "Quên"
        case 2: "Khó"
        case 3: "Được"
        default: "Dễ"
        }
    }
}
