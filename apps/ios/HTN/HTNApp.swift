import HTNCore
import SwiftUI

@main
struct HTNApp: App {
    var body: some Scene {
        WindowGroup {
            LearningTabs()
        }
    }
}

private struct LearningTabs: View {
    @Environment(\.colorScheme) private var colorScheme

    private var theme: Theme { colorScheme == .dark ? .dark : .light }

    var body: some View {
        TabView {
            screen("Hôm nay", message: "Chưa có lượt ôn đến hạn.")
                .tabItem { Label("Hôm nay", systemImage: "calendar") }
            screen("Học", message: "Chưa có bài học.")
                .tabItem { Label("Học", systemImage: "book") }
            screen("Ôn tập", message: "Chưa có lượt ôn đến hạn.")
                .tabItem { Label("Ôn tập", systemImage: "rectangle.on.rectangle") }
            screen("Cá nhân", message: "Chưa có hồ sơ học tập.")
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

private extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 255) / 255,
            green: Double((rgb >> 8) & 255) / 255,
            blue: Double(rgb & 255) / 255
        )
    }
}
