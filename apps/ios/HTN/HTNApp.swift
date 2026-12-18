import HTNCore
import SwiftUI

let htnAPIOrigin: URL = {
    #if targetEnvironment(simulator)
    URL(string: "http://127.0.0.1:8787")!
    #else
    URL(string: "https://worker.example.invalid")!
    #endif
}()

@main
struct HTNApp: App {
    @UIApplicationDelegateAdaptor(OfflineDelegate.self) private var delegate
    @AppStorage("htn-theme") private var deviceTheme = DeviceTheme.system

    var body: some Scene {
        WindowGroup {
            LearningTabs(deviceTheme: $deviceTheme, delegate: delegate)
                .preferredColorScheme(deviceTheme.colorScheme)
        }
    }
}

private struct LearningTabs: View {
    enum Tab { case today, study, review, account }
    @Binding var deviceTheme: DeviceTheme
    @ObservedObject var delegate: OfflineDelegate
    @StateObject private var model = OfflineModel()
    @StateObject private var reminders = LocalReminders()
    @StateObject private var player = OfflinePlayer()
    @State private var selection = Tab.today
    @State private var showQuick = false
    @State private var showStarter = false
    @State private var pendingBedtime = false
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var phase
    private var theme: Theme { colorScheme == .dark ? .dark : .light }

    var body: some View {
        TabView(selection: $selection) {
            NavigationStack {
                List {
                    Section("Kế hoạch hôm nay") {
                        Text(model.online ? "Có kết nối" : "Ngoại tuyến")
                        if let pack = model.pack { Text("Đã tải học liệu bản \(pack.version)") }
                        else { Button("Mở tab Học để tải gói") { selection = .study } }
                        if let completion = model.reviews?.lastQuickCompletion, Calendar.current.isDateInToday(completion) {
                            Text("Đã hoàn tất phiên ôn hôm nay.")
                        }
                        Text("\(model.reviews?.pending.count ?? 0) lượt chờ đồng bộ")
                    }
                    QuickReviewChoices(model: model, open: openQuick)
                    if let projection = model.projection {
                        NavigationLink("Dự báo tải ôn") {
                            List {
                                Section {
                                    let forecast = StudyForecast.workload(due: projection.units.compactMap { $0.card?.dueMs })
                                    ForEach(forecast, id: \.days) { window in
                                        let horizon = "\(window.days) ngày"
                                        let count = "\(window.count) mục dự kiến"
                                        LabeledContent(horizon, value: count)
                                            .accessibilityElement(children: .ignore)
                                            .accessibilityLabel(horizon)
                                            .accessibilityValue(count)
                                            .accessibilityIdentifier("forecast-\(window.days)")
                                    }
                                } footer: {
                                    Text("Dựa vào lịch FSRS trên máy, gồm mục quá hạn. Chưa tính lần lặp hoặc học liệu mới.")
                                }
                            }.navigationTitle("Dự báo tải ôn")
                        }
                    }
                }.navigationTitle("Hôm nay")
            }
            .tabItem { Label("Hôm nay", systemImage: "calendar") }.tag(Tab.today)
            KnowledgeScreen(model: model, player: player).id(model.session?.ownerId).tabItem { Label("Học", systemImage: "book") }.tag(Tab.study)
            MemoryScreen(model: model, open: openQuick).id(model.session?.ownerId).tabItem { Label("Ôn tập", systemImage: "rectangle.on.rectangle") }.tag(Tab.review)
            AccountScreen(theme: $deviceTheme, model: model, reminders: reminders)
                .tabItem { Label("Cá nhân", systemImage: "person.crop.circle") }.tag(Tab.account)
        }
        .tint(Color(rgb: theme.action))
        .sheet(isPresented: $showQuick) { QuickReviewScreen(model: model) }
        .sheet(isPresented: $showStarter) { NavigationStack { OfflineStarter() } }
        .task {
            await model.open()
            prepareBedtime()
            reminders.refresh(completion: model.reviews?.lastQuickCompletion)
        }
        .onChange(of: phase) { _, value in
            if value == .active {
                Task { await model.reloadLocal(); await model.synchronize() }
                reminders.refresh(completion: model.reviews?.lastQuickCompletion)
                player.updateClock()
            }
        }
        .onChange(of: model.reviews?.lastQuickCompletion) { _, value in reminders.refresh(completion: value) }
        .onChange(of: model.session?.ownerId) { _, _ in player.stop() }
        .onChange(of: model.pack?.version) { _, _ in prepareBedtime() }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
            reminders.refresh(completion: model.reviews?.lastQuickCompletion)
        }
        .onReceive(delegate.$destination) { if let url = $0 { open(url) } }
        .onOpenURL { open($0) }
    }

    private func openQuick(_ minutes: Int?) {
        selection = .review
        Task {
            if let minutes { await model.startQuick(minutes) }
            if model.quick?.finished == false { showQuick = true }
        }
    }

    private func open(_ url: URL) {
        switch OfflineDestination.parse(url) {
        case .today: selection = .today
        case .review: selection = .review
        case .bedtime:
            selection = .review
            pendingBedtime = true
            prepareBedtime()
        case .starter: selection = .study; showStarter = true
        case nil: break
        }
    }

    private func prepareBedtime() {
        guard pendingBedtime, model.pack != nil, model.reviews != nil else { return }
        pendingBedtime = false
        if model.quick?.finished == false && model.quick?.minutes != 1 { return }
        openQuick(1)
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
