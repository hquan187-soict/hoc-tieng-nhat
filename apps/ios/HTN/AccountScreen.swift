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
    private var accent: Color { scheme == .dark ? Color(rgb: Theme.dark.action) : Color(red: 0.14, green: 0.40, blue: 0.70) }
    private var canvas: Color { scheme == .dark ? Color(rgb: 0x171a18) : Color(rgb: 0xf2f7fd) }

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
                .foregroundStyle(.secondary).font(.subheadline).multilineTextAlignment(.center)
            pill("envelope") {
                TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            pill("lock") {
                Group {
                    if visible { TextField("Mật khẩu", text: $password) }
                    else { SecureField("Mật khẩu", text: $password) }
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
            }.buttonStyle(LoginStyle(accent: accent))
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
                                .buttonStyle(.borderedProminent).tint(scheme == .dark ? .green.opacity(0.4) : accent)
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
                    NavigationLink("Mẫu giao diện") { FoundationPreview() }
                }
            }.scrollContentBackground(.hidden).background(canvas).tint(accent).navigationTitle("Cá nhân")
        }
    }
}

private struct LoginStyle: ButtonStyle {
    let accent: Color
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let down = configuration.isPressed && !reduce
        configuration.label.font(.headline)
            .frame(minWidth: 170, minHeight: 46)
            .foregroundStyle(scheme == .dark ? Color.black : .white)
            .background(accent, in: Capsule())
            .background(Capsule().fill(accent.opacity(0.45)).offset(y: down ? 1 : 4))
            .offset(y: down ? 3 : 0).opacity(enabled ? (configuration.isPressed ? 0.85 : 1) : 0.84)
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
                .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
                Button(showMeaning ? "Xem tiếng Nhật" : "Xem nghĩa tiếng Việt") {
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.16)) { showMeaning.toggle() }
                }
                .buttonStyle(FoundationActionStyle())
            }
            .padding()
        }
        .navigationTitle("Mẫu giao diện")
    }
}

private struct FoundationActionStyle: ButtonStyle {
    @Environment(\.colorScheme) private var colorScheme

    func makeBody(configuration: Configuration) -> some View {
        let theme: Theme = colorScheme == .dark ? .dark : .light
        configuration.label
            .fontWeight(.semibold)
            .foregroundStyle(Color(rgb: theme.onAction))
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .background(Color(rgb: theme.action), in: RoundedRectangle(cornerRadius: 12))
            .overlay {
                if configuration.isPressed {
                    RoundedRectangle(cornerRadius: 12).strokeBorder(Color(rgb: theme.onAction), lineWidth: 2)
                }
            }
    }
}

#Preview {
    NavigationStack { FoundationPreview() }
}
