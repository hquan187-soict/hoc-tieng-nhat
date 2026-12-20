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
    @State private var email = ""
    @State private var password = ""
    @State private var visible = false
    @Environment(\.colorScheme) private var scheme
    @AppStorage("htn-swipe") private var swipe = false
    @AppStorage("htn-goal") private var goal = 20
    private var palette: Theme { scheme == .dark ? .dark : .light }
    private var accent: Color { Color(rgb: palette.action) }
    private var muted: Color { Color(rgb: palette.muted) }
    private var canvas: Color { Color(rgb: palette.canvas) }

    private func pill(_ icon: String, @ViewBuilder field: () -> some View) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).foregroundStyle(accent).accessibilityHidden(true)
            field()
        }
        .padding(.horizontal, 16).frame(minHeight: 50)
        .background(canvas, in: Capsule())
        .overlay(Capsule().stroke(accent.opacity(0.45)))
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
            Form {
                Section {
                    if model.owner != nil || model.remembered {
                        VStack(spacing: 12) {
                            Image(systemName: "person.crop.circle.fill").font(.largeTitle).foregroundStyle(accent)
                            Text(model.owner?.email ?? "Tài khoản học").font(.headline).lineLimit(1).truncationMode(.middle)
                            Text(model.online ? model.syncStatus : "Ngoại tuyến").font(.subheadline)
                            Button("Đồng bộ ngay") { Task { await model.synchronize() } }
                                .buttonStyle(ActionStyle())
                                .disabled(!model.online)
                            Button("Đăng xuất") { Task { await model.logout() } }.buttonStyle(.bordered)
                        }.frame(maxWidth: .infinity)
                    } else {
                        signIn
                        if let session = model.session, session.ownerId != "guest" {
                            Button("Đăng xuất") { Task { await model.logout() } }.buttonStyle(.bordered)
                        }
                    }
                    Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ")
                    if let time = model.lastSync { LabeledContent("Lần cập nhật", value: time.formatted(date: .omitted, time: .shortened)) }
                }.disabled(model.connecting)
                .listRowBackground(scheme == .dark ? Color(rgb: 0x222723) : Color.white)
                ReminderSettings(reminders: reminders, completed: model.reviews?.lastQuickCompletion)
                Section("Cài đặt") {
                    Picker("Giao diện", selection: $theme) {
                        ForEach(DeviceTheme.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    Picker("Chấm thẻ", selection: $swipe) {
                        Text("Nút").tag(false)
                        Text("Vuốt").tag(true)
                    }
                    Stepper("Mục tiêu ngày · \(goal) thẻ", value: $goal, in: 1...9999)
                    NavigationLink("Mẫu giao diện") { FoundationPreview() }
                    DisclosureGroup("Nguồn học liệu") {
                        Text("JMdict và KANJIDIC2 của James William Breen và [EDRDG](https://www.edrdg.org/edrdg/licence.html), chọn lọc và dịch sang tiếng Việt theo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).")
                        Text("Nhãn cấp độ tham khảo [OpenJLPT](https://github.com/evanclan/OpenJLPT/blob/v0.2.0/NOTICE.md), Jonathan Waller và EDRDG.")
                        Text("Audio mẫu tổng hợp bằng HTS Voice Mei · Nagoya Institute of Technology · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)")
                    }
                }
            }.scrollContentBackground(.hidden).background(canvas).tint(accent).navigationTitle("Cá nhân")
        }
    }
}

struct ActionStyle: ButtonStyle {
    var round = false
    private var accent: Color { Color(rgb: (scheme == .dark ? Theme.dark : .light).action) }
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let down = configuration.isPressed && !reduce
        configuration.label.font(.headline)
            .frame(minWidth: round ? 68 : 170, minHeight: round ? 68 : 46)
            .foregroundStyle(scheme == .dark ? Color.black : .white)
            .background(accent, in: Capsule())
            .background(Capsule().fill(accent.opacity(0.45)).offset(y: down ? 1 : 4))
            .offset(y: down ? 3 : 0).opacity(enabled ? (configuration.isPressed ? 0.85 : 1) : 0.96)
            .animation(reduce ? .easeOut(duration: 0.12) : .snappy, value: configuration.isPressed)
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
                .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 22))
                Button(showMeaning ? "Xem tiếng Nhật" : "Xem nghĩa tiếng Việt") {
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.16)) { showMeaning.toggle() }
                }
                .buttonStyle(ActionStyle())
            }
            .padding()
        }
        .navigationTitle("Mẫu giao diện")
    }
}

#Preview {
    NavigationStack { FoundationPreview() }
}
