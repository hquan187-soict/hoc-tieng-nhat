import HTNCore
import SwiftUI

enum DeviceTheme: String, CaseIterable {
    case system, light, dark

    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    var label: String {
        switch self {
        case .system: "Theo hệ thống"
        case .light: "Sáng"
        case .dark: "Tối"
        }
    }
}

struct AccountScreen: View {
    @Binding var theme: DeviceTheme
    @ObservedObject var model: OfflineModel
    @ObservedObject var reminders: LocalReminders
    let now: Date
    let open: (StudyStart) -> Void
    @Environment(\.colorScheme) private var scheme
    @AppStorage("htn-ruby") private var ruby = RubyMode.level
    @State private var email = ""
    @State private var password = ""
    @State private var visible = false
    @AppStorage("htn-swipe") private var swipe = false
    @AppStorage("htn-goal") private var goal = 20
    private var muted: Color { Paper.muted }

    private func pill(_ icon: String, @ViewBuilder field: () -> some View) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).foregroundStyle(muted).accessibilityHidden(true)
            field()
        }
        .padding(.horizontal, 16).frame(minHeight: 50)
        .paperCard(Paper.canvas)
    }

    private var signIn: some View {
        VStack(spacing: 14) {
            Text("Chào bạn!").font(.title.bold())
            Text(model.session?.ownerId == "guest" ? "Đăng nhập để đồng bộ lượt học trên các thiết bị."
                 : "Đăng nhập lại để đồng bộ. Bạn vẫn có thể học ngoại tuyến.")
                .foregroundStyle(muted).font(.subheadline).multilineTextAlignment(.center)
            pill("envelope") {
                TextField("Email", text: $email, prompt: Text("Email").foregroundColor(muted)).textContentType(.username).keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            pill("lock") {
                Group {
                    if visible { TextField("Mật khẩu", text: $password, prompt: Text("Mật khẩu").foregroundColor(muted)) }
                    else { SecureField("Mật khẩu", text: $password, prompt: Text("Mật khẩu").foregroundColor(muted)) }
                }.textContentType(.password).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button { visible.toggle() } label: {
                    Image(systemName: visible ? "eye.slash" : "eye").frame(width: 44, height: 44)
                }.buttonStyle(.borderless).accessibilityLabel(visible ? "Ẩn mật khẩu" : "Hiện mật khẩu")
            }
            if !model.syncStatus.isEmpty && !model.connecting {
                Text(model.syncStatus).font(.subheadline).multilineTextAlignment(.center)
            }
            Button {
                let entered = password
                password = ""
                visible = false
                Task { await model.login(email: email.trimmingCharacters(in: .whitespacesAndNewlines), password: entered) }
            } label: {
                if model.connecting { ProgressView().accessibilityLabel("Đang đăng nhập") }
                else { Text("Đăng nhập") }
            }.buttonStyle(ActionStyle())
                .disabled(!model.online || email.isEmpty || password.isEmpty)
        }.padding(.vertical, 8)
    }

    var body: some View {
        NavigationStack {
            PaperList {
                Section {
                    if model.owner != nil || model.remembered {
                        VStack(spacing: 12) {
                            CatView().frame(height: 56)
                            Text(model.owner?.email ?? "Tài khoản học").font(.headline).lineLimit(1).truncationMode(.middle)
                            if model.online { Text(model.syncStatus).font(.subheadline) }
                            Button("Đồng bộ ngay") { Task { await model.synchronize() } }
                                .buttonStyle(ActionStyle())
                                .disabled(!model.online)
                            Button("Đăng xuất") { Task { await model.logout() } }.buttonStyle(PlainStyle())
                        }.frame(maxWidth: .infinity)
                    } else {
                        signIn
                        if let session = model.session, session.ownerId != "guest" {
                            Button("Đăng xuất") { Task { await model.logout() } }.buttonStyle(PlainStyle())
                        }
                    }
                    Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ")
                    if let time = model.lastSync { LabeledContent("Lần cập nhật", value: time.formatted(date: .omitted, time: .shortened)) }
                    if !model.online { Text("Ngoại tuyến").foregroundStyle(muted) }
                }.disabled(model.connecting)
                MaterialsSection(model: model, open: open)
                if let projection = model.projection { RhythmSection(projection: projection, now: now) }
                ReminderSettings(reminders: reminders, completed: model.reviews?.lastQuickCompletion)
                Section("Cài đặt") {
                    Picker("Giao diện", selection: $theme) {
                        ForEach(DeviceTheme.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Picker("Phiên âm", selection: $ruby) {
                        ForEach(RubyMode.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Picker("Chấm thẻ", selection: $swipe) {
                        Text("Nút").tag(false)
                        Text("Vuốt").tag(true)
                    }
                    Stepper("Mục tiêu ngày · \(goal) thẻ", value: $goal, in: 1...9999)
                    if let owner = model.owner { RetentionSetting(model: model, owner: owner) }
                    NavigationLink("Mẫu giao diện") { FoundationPreview() }
                    DisclosureGroup("Nguồn học liệu") {
                        Text("JMdict và KANJIDIC2 của James William Breen và [EDRDG](https://www.edrdg.org/edrdg/licence.html), chọn lọc và dịch sang tiếng Việt theo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).")
                        Text("Nhãn cấp độ tham khảo [OpenJLPT](https://github.com/evanclan/OpenJLPT/blob/v0.2.0/NOTICE.md), Jonathan Waller và EDRDG.")
                        Text("Hình minh họa: All emojis designed by [OpenMoji](https://openmoji.org/) – the open-source emoji and icon project. License: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).")
                        Text("Audio mẫu tổng hợp bằng HTS Voice Mei · Nagoya Institute of Technology · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)")
                    }
                }
            }.navigationTitle("Tôi").toolbar {
                Button { theme = scheme == .dark ? .light : .dark } label: { ArtIcon(scheme == .dark ? "sun" : "moon", size: 24).frame(minWidth: 44, minHeight: 44) }
                    .accessibilityLabel(scheme == .dark ? "Đổi sang nền sáng" : "Đổi sang nền tối")
            }
        }
    }
}

private struct RhythmSection: View {
    let projection: MemoryProjection
    let now: Date
    @AppStorage("htn-goal") private var goal = 20

    var body: some View {
        let progress = DailyProgress(projection, now: now)
        Section("Nhịp học") {
            LabeledContent("Chuỗi ngày học", value: "\(progress.streak) ngày")
            LabeledContent("Hôm nay", value: "\(progress.done)/\(goal) thẻ")
            NavigationLink("Dự báo tải ôn") {
                PaperList {
                    Section {
                        ForEach(StudyForecast.workload(due: projection.units.compactMap { $0.card?.dueMs }), id: \.days) { window in
                            let horizon = "\(window.days) ngày"
                            let count = "\(window.count) mục dự kiến"
                            LabeledContent(horizon, value: count)
                                .accessibilityElement(children: .ignore)
                                .accessibilityLabel(horizon)
                                .accessibilityValue(count)
                                .accessibilityIdentifier("forecast-\(window.days)")
                        }
                    } footer: {
                        Text("Tính cả mục đã quá hạn. Chưa tính lần lặp hoặc từ mới.")
                    }
                }.navigationTitle("Dự báo tải ôn")
            }
        }
    }
}

private struct RetentionSetting: View {
    @ObservedObject var model: OfflineModel
    let owner: OwnerSession
    @State private var retention = 90
    @State private var busy = false
    @State private var message = ""
    @State private var requested: (retention: Int, id: UUID)?

    var body: some View {
        Group {
            Stepper("Mục tiêu ghi nhớ \(retention)%", value: $retention, in: 70...97)
            Button("Lưu mục tiêu ghi nhớ") { Task { await save() } }
        }.disabled(busy || !model.online || model.connecting)
        .onChange(of: model.projection?.config.retention, initial: true) { _, value in
            retention = Int(((value ?? 0.9) * 100).rounded())
        }
        if !message.isEmpty { Text(message) }
    }

    private func save() async {
        // Retrying the same goal must not create a second configuration.
        let id = requested?.retention == retention ? requested!.id : UUID()
        requested = (retention, id)
        busy = true
        message = ""
        defer { busy = false }
        do {
            try await model.api.saveRetention(Double(retention) / 100, id: id, using: owner)
            await model.synchronize()
            requested = nil
        } catch { message = "Chưa cập nhật được. Lượt học trên máy vẫn được giữ." }
    }
}

private struct FoundationPreview: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var furigana = true
    @State private var showMeaning = false
    private let japanese: [JapaneseSegment] = [
        .init("今日", reading: "きょう"), .init("は"), .init("日本語", reading: "にほんご"),
        .init("を"), .init("勉強", reading: "べんきょう"), .init("します。"),
        .init("学校", reading: "がっこう"), .init("で"), .init("漢字", reading: "かんじ"), .init("を読みます。"),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Toggle("Hiện furigana", isOn: $furigana)
                Group {
                    if showMeaning { Text("Hôm nay tôi học tiếng Nhật. Tôi đọc chữ Hán ở trường.") }
                    else { JapaneseText(japanese, furigana: furigana) }
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
                .paperCard()
                Button(showMeaning ? "Xem tiếng Nhật" : "Xem nghĩa tiếng Việt") {
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.16)) { showMeaning.toggle() }
                }
                .buttonStyle(ActionStyle())
            }
            .padding()
        }
        .studySurface()
        .navigationTitle("Mẫu giao diện")
    }
}

#Preview {
    NavigationStack { FoundationPreview() }
}
