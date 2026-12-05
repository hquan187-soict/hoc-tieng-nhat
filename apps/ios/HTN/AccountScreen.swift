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
    @Binding var memoryAccount: MemoryAccount?
    @State private var email = ""
    @State private var password = ""
    @State private var owner: OwnerSession?
    @State private var local: SyncSession?
    @State private var store: SQLiteSyncStore?
    @State private var working = false
    @State private var needsRetry = false
    @State private var status = ""

    private let client = OwnerClient(origin: htnAPIOrigin)

    var body: some View {
        NavigationStack {
            Form {
                Section("Tài khoản") {
                    if let owner {
                        Text("Đã đăng nhập.")
                        if needsRetry { Button("Thử nhập lại") { Task { await importGuest(owner) } } }
                        Button("Đăng xuất") { Task { await signOut(owner) } }
                    } else {
                        Text("Bạn đang dùng chế độ khách. Lượt học được giữ trên thiết bị này.")
                        TextField("Email", text: $email)
                            .textContentType(.username)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        SecureField("Mật khẩu", text: $password)
                            .textContentType(.password)
                        Button("Đăng nhập") { Task { await signIn() } }
                            .disabled(email.isEmpty || password.isEmpty)
                    }
                    if working {
                        ProgressView("Đang xử lý…")
                    } else if !status.isEmpty {
                        Text(status).foregroundStyle(.secondary)
                    }
                }
                .disabled(working)
                Section("Cài đặt") {
                    Picker("Giao diện", selection: $theme) {
                        ForEach(DeviceTheme.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    NavigationLink("Mẫu giao diện") { FoundationPreview() }
                }
            }
            .navigationTitle("Cá nhân")
        }
    }

    private func signIn() async {
        working = true
        status = ""
        defer { working = false }
        let entered = password
        password = ""
        let signedIn: OwnerSession
        do {
            signedIn = try await client.login(email: email.trimmingCharacters(in: .whitespacesAndNewlines), password: entered)
        } catch {
            status = "Đăng nhập chưa thành công. Kiểm tra thông tin và kết nối rồi thử lại."
            return
        }
        owner = signedIn
        do {
            let folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true)
            let database = try SQLiteSyncStore(url: folder.appendingPathComponent("review-sync.sqlite"))
            let session = try await database.activate(ownerId: signedIn.ownerId.uuidString)
            local = session
            store = database
            memoryAccount = MemoryAccount(owner: signedIn, store: database, local: session)
            await importGuest(signedIn)
        } catch {
            status = "Không mở được kho dữ liệu trên máy. Đăng xuất rồi thử lại."
        }
    }

    private func importGuest(_ signedIn: OwnerSession) async {
        guard let store, let local else { return }
        working = true
        status = ""
        defer { working = false }
        do {
            try await client.importGuest(store: store, in: local, using: signedIn)
            needsRetry = false
        } catch {
            needsRetry = true
            status = "Chưa nhập xong dữ liệu khách. Lượt chưa xác nhận vẫn được giữ trên máy."
        }
    }

    private func signOut(_ signedIn: OwnerSession) async {
        working = true
        status = ""
        defer { working = false }
        if let local, let store {
            do { try await store.logout(local) }
            catch {
                status = "Chưa khóa được dữ liệu trên máy. Thử đăng xuất lại."
                return
            }
        }
        owner = nil
        memoryAccount = nil
        local = nil
        store = nil
        needsRetry = false
        do { try await client.logout(signedIn) }
        catch { status = "Đã thoát trên máy này. Máy chủ chưa xác nhận đăng xuất." }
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
