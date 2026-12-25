import WidgetKit
import HTNCore
import SwiftUI

let htnAPIOrigin: URL = {
    #if targetEnvironment(simulator)
    URL(string: "http://127.0.0.1:8787")!
    #else
    URL(string: Bundle.main.object(forInfoDictionaryKey: "HTNAPIOrigin") as? String ?? "https://unconfigured.invalid")!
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

struct LearningTabs: View {
    enum Tab { case station, line, review, me }
    @Binding var deviceTheme: DeviceTheme
    @ObservedObject var delegate: OfflineDelegate
    @StateObject private var model = OfflineModel()
    @StateObject private var reminders = LocalReminders()
    @StateObject private var player = OfflinePlayer()
    @AppStorage("htn-goal") private var goal = 20
    @AppStorage("htn-celebrated") private var celebrated = 0.0
    @State private var now = Date()
    @State private var celebrating = false
    private var progress: DailyProgress { DailyProgress(model.projection, now: max(now, Date())) }
    @State private var selection = Tab.station
    /// The line shown on the roadmap; nil follows the current lesson.
    @State private var line: String?
    @State private var showQuick = false
    @State private var showStarter = false
    @State private var pendingBedtime = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        TabView(selection: $selection) {
            HomeScreen(model: model, open: open, go: { line = nil; selection = $0 }, line: { line = $0; selection = .line })
            .tabItem { Label("Sân ga", image: "icon-home") }.tag(Tab.station)
            RoadmapScreen(model: model, level: $line, open: open, go: { selection = $0 }).id(model.session?.ownerId)
                .tabItem { Label("Lộ trình", image: "icon-line") }.tag(Tab.line)
            MemoryScreen(model: model, player: player, open: open).id(model.session?.ownerId)
                .tabItem { Label("Ôn tập", image: "icon-cards") }.tag(Tab.review)
            AccountScreen(theme: $deviceTheme, model: model, reminders: reminders, now: now, open: open)
                .tabItem { Label("Tôi", image: "icon-me") }.tag(Tab.me)
        }
        .paperText()
        .environmentObject(player)
        .environment(\.kanjiLevels, model.kanji)
        .buttonBorderShape(.roundedRectangle(radius: 14))
        .overlay { if !showQuick && celebrating { Celebration() } }
        .onReceive(Timer.publish(every: 30, on: .main, in: .common).autoconnect()) { now = $0; Task { await model.refreshStudy() } }
        .onChange(of: progress, initial: true) { _, value in
            publish(value)
            celebrate(value)
        }
        .onChange(of: model.study?.lesson?.n) { _, _ in publish(progress) }
        .onChange(of: goal) { _, _ in celebrate(progress) }
        .task(id: celebrating) {
            guard celebrating else { return }
            try? await Task.sleep(for: .seconds(3))
            celebrating = false
        }
        .sheet(isPresented: $showQuick) { QuickReviewScreen(model: model, home: { selection = .station }, open: open).overlay { if celebrating { Celebration() } }.paperText()
            .environment(\.kanjiLevels, model.kanji) }
        .sheet(isPresented: $showStarter) { NavigationStack { OfflineStarter() }.paperText() }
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

    private func celebrate(_ value: DailyProgress) {
        guard value.done >= goal, celebrated != value.day.timeIntervalSince1970 else { return }
        celebrated = value.day.timeIntervalSince1970
        celebrating = true
    }

    private func open(_ kind: StudyStart) {
        Task {
            showQuick = await model.start(kind)
            // The review tab says why nothing opened.
            if !showQuick { selection = .review }
        }
    }

    private func publish(_ value: DailyProgress) {
        guard FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.dev.hoctiengnhat.app") != nil else { return }
        var counts: [String: Any] = ["streak": value.streak, "due": value.due]
        if let lesson = model.study?.lesson {
            counts.merge(["lesson": lesson.n, "level": lesson.level, "title": lesson.title]) { $1 }
        }
        UserDefaults(suiteName: "group.dev.hoctiengnhat.app")?.set(counts, forKey: "progress")
        WidgetCenter.shared.reloadTimelines(ofKind: "htn-knowledge")
    }

    private func open(_ url: URL) {
        switch OfflineDestination.parse(url) {
        case .today: selection = .station
        case .review: selection = .review
        case .bedtime:
            selection = .review
            pendingBedtime = true
            prepareBedtime()
        case .starter: selection = .review; showStarter = true
        case nil: break
        }
    }

    private func prepareBedtime() {
        guard pendingBedtime, model.pack != nil, model.reviews != nil else { return }
        pendingBedtime = false
        if model.quick?.finished == false && model.quick?.minutes != 1 { return }
        open(.due(minutes: 1, limit: 5))
    }
}

struct Celebration: View {
    var message: String? = "Bạn đã đạt mục tiêu ngày!"
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var fall = false
    var body: some View {
        GeometryReader { frame in
            if !reduced {
                ForEach(0..<28, id: \.self) { i in
                    Rectangle().fill([Paper.action, Paper.route("N5").fill, Paper.route("N4").fill, Paper.route("N3").fill][i % 4])
                        .frame(width: 7, height: 13)
                        .rotationEffect(.degrees(fall ? 540 : 0))
                        .position(x: frame.size.width * CGFloat(i) / 28, y: fall ? frame.size.height + 20 : -20)
                        .animation(.easeIn(duration: 1.4 + Double(i % 5) * 0.22), value: fall)
                }
            }
            if let message { HStack { CatView().frame(height: 34); Text(message).font(.headline) }.padding(12)
                .paperCard().frame(maxWidth: .infinity)
                .opacity(fall ? 1 : 0).animation(.easeIn(duration: 0.2), value: fall) }
        }.allowsHitTesting(false).onAppear { fall = true }
    }
}
