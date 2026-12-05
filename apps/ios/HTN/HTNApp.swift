import HTNCore
import SwiftUI

let htnAPIOrigin: URL = {
    #if targetEnvironment(simulator) || DEBUG
    URL(string: "http://127.0.0.1:8787")!
    #else
    URL(string: "https://worker.example.invalid")!
    #endif
}()

@main
struct HTNApp: App {
    @AppStorage("htn-theme") private var deviceTheme = DeviceTheme.system
    var body: some Scene {
        WindowGroup {
            LearningTabs(deviceTheme: $deviceTheme)
                .preferredColorScheme(deviceTheme.colorScheme)
        }
    }
}

private struct LearningTabs: View {
    @Binding var deviceTheme: DeviceTheme
    @State private var memoryAccount: MemoryAccount?
    @Environment(\.colorScheme) private var colorScheme

    private var theme: Theme { colorScheme == .dark ? .dark : .light }

    var body: some View {
        TabView {
            screen("Hôm nay", message: "Chưa có lượt ôn đến hạn.")
                .tabItem { Label("Hôm nay", systemImage: "calendar") }
            KnowledgeScreen(account: memoryAccount)
                .tabItem { Label("Học", systemImage: "book") }
            MemoryScreen(account: memoryAccount)
                .tabItem { Label("Ôn tập", systemImage: "rectangle.on.rectangle") }
            AccountScreen(theme: $deviceTheme, memoryAccount: $memoryAccount)
                .tabItem { Label("Cá nhân", systemImage: "person.crop.circle") }
        }
        .tint(Color(rgb: theme.action))
    }

    private func screen(_ title: String, message: String) -> some View {
        NavigationStack {
            Text(message)
                .foregroundStyle(Color(rgb: theme.muted))
                .padding()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(rgb: theme.canvas).ignoresSafeArea())
                .foregroundStyle(Color(rgb: theme.text))
                .navigationTitle(title)
        }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 255) / 255,
            green: Double((rgb >> 8) & 255) / 255,
            blue: Double(rgb & 255) / 255
        )
    }
}
