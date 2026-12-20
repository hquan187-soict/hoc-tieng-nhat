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

private struct LearningTabs: View {
    enum Tab { case today, study, review, account }
    @Binding var deviceTheme: DeviceTheme
    @ObservedObject var delegate: OfflineDelegate
    @StateObject private var model = OfflineModel()
    @StateObject private var reminders = LocalReminders()
    @StateObject private var player = OfflinePlayer()
    @AppStorage("htn-goal") private var goal = 20
    @AppStorage("htn-study-level") private var level = "N5"
    @AppStorage("htn-celebrated") private var celebrated = 0.0
    @State private var now = Date()
    @State private var celebrating = false
    private var progress: DailyProgress { DailyProgress(model.projection, now: max(now, Date())) }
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
                    dashboard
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
                            }.studySurface().navigationTitle("Dự báo tải ôn")
                        }
                    }
                }.studySurface().navigationTitle("Hôm nay")
            }
            .tabItem { Label("Hôm nay", systemImage: selection == .today ? "calendar.circle.fill" : "calendar") }.tag(Tab.today)
            KnowledgeScreen(model: model, player: player).id(model.session?.ownerId).tabItem { Label("Học", systemImage: selection == .study ? "book.fill" : "book") }.tag(Tab.study)
            MemoryScreen(model: model, open: openQuick).id(model.session?.ownerId).tabItem { Label("Ôn tập", systemImage: selection == .review ? "rectangle.on.rectangle.fill" : "rectangle.on.rectangle") }.tag(Tab.review)
            AccountScreen(theme: $deviceTheme, model: model, reminders: reminders)
                .tabItem { Label("Cá nhân", systemImage: selection == .account ? "person.crop.circle.fill" : "person.crop.circle") }.tag(Tab.account)
        }
        .tint(Color(rgb: theme.action))
        .buttonBorderShape(.capsule)
        .overlay { if !showQuick && celebrating { Celebration() } }
        .onReceive(Timer.publish(every: 30, on: .main, in: .common).autoconnect()) { now = $0 }
        .onChange(of: progress, initial: true) { _, value in
            if FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.dev.hoctiengnhat.app") != nil {
                UserDefaults(suiteName: "group.dev.hoctiengnhat.app")?.set(["streak": value.streak, "due": value.due], forKey: "progress")
                WidgetCenter.shared.reloadTimelines(ofKind: "htn-knowledge")
            }
            celebrate(value)
        }
        .onChange(of: goal) { _, _ in celebrate(progress) }
        .task(id: celebrating) {
            guard celebrating else { return }
            try? await Task.sleep(for: .seconds(3))
            celebrating = false
        }
        .sheet(isPresented: $showQuick) { QuickReviewScreen(model: model, home: { selection = .today }).overlay { if celebrating { Celebration() } } }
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

    private func celebrate(_ value: DailyProgress) {
        guard value.done >= goal, celebrated != value.day.timeIntervalSince1970 else { return }
        celebrated = value.day.timeIntervalSince1970
        celebrating = true
    }

    private var dashboard: some View {
        let stats = progress
        let hour = Calendar.current.component(.hour, from: now)
        let known = Set(model.projection?.units.filter { $0.card != nil }.map(\.memoryUnitId) ?? [])
        return Section {
            VStack(spacing: 14) {
                Text(hour < 11 ? "Chào buổi sáng! ☀️" : hour < 14 ? "Chào buổi trưa! ☀️" : hour < 18 ? "Chào buổi chiều! ☀️" : "Chào buổi tối! 🌙")
                    .font(.title2.bold()).padding(.leading, 12).frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 7) {
                    metric("Thẻ cần ôn") { Text("\(stats.due)").foregroundStyle(.tint) }
                    metric("Chuỗi ngày") { Text("🔥\(stats.streak)").contentTransition(.numericText()) }
                    metric("Mục tiêu ngày") {
                        ZStack {
                            Circle().stroke(Color.secondary.opacity(0.17), lineWidth: 6)
                            Circle().trim(from: 0, to: min(1, Double(stats.done) / Double(goal)))
                                .stroke(Color(rgb: theme.action), lineWidth: 6).rotationEffect(.degrees(-90))
                            Text("\(stats.done)/\(goal)").font(.subheadline.bold()).padding(4)
                        }.frame(width: 64, height: 64)
                    }
                }
                Button("Ôn ngay") { openQuick(model.quick?.finished == false ? nil : 3) }
                    .buttonStyle(ActionStyle())
            }.padding(.bottom, 16).listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
            if let pack = model.pack, let entry = pack.entries.first(where: {
                $0.level == level && $0.senses.contains { !known.contains($0.unitId) }
            }) {
                NavigationLink("Bài tiếp theo · \(level) · \(entry.text)") {
                    KnowledgeDetail(entry: entry, entries: pack.entries)
                }
            } else {
                Button("Bài tiếp theo · Mở Học · \(level)") { selection = .study }
            }
        }
    }

    private func metric<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack {
            Text(title).font(.caption.bold())
            content().font(.title.bold()).frame(height: 76)
        }.lineLimit(1).minimumScaleFactor(0.65).padding(.vertical, 12)
            .frame(maxWidth: .infinity)
            .background(colorScheme == .dark ? Color(rgb: 0x222723) : .white, in: RoundedRectangle(cornerRadius: 22))
            .shadow(color: .black.opacity(0.09), radius: 0, y: 4)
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

struct Celebration: View {
    var message: String? = "🎉 Bạn đã đạt mục tiêu ngày!"
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var fall = false
    var body: some View {
        GeometryReader { frame in
            if !reduced {
                ForEach(0..<28, id: \.self) { i in
                    Rectangle().fill([Color.orange, .mint, .blue, .pink][i % 4])
                        .frame(width: 7, height: 13)
                        .rotationEffect(.degrees(fall ? 540 : 0))
                        .position(x: frame.size.width * CGFloat(i) / 28, y: fall ? frame.size.height + 20 : -20)
                        .animation(.easeIn(duration: 1.4 + Double(i % 5) * 0.22), value: fall)
                }
            }
            if let message { Text(message).font(.headline).padding()
                .background(.regularMaterial, in: Capsule()).frame(maxWidth: .infinity)
                .opacity(fall ? 1 : 0).animation(.easeIn(duration: 0.2), value: fall) }
        }.allowsHitTesting(false).onAppear { fall = true }
    }
}

extension View {
    func studySurface() -> some View {
        scrollContentBackground(.hidden).background(Color(uiColor: UIColor { traits in
            UIColor(Color(rgb: (traits.userInterfaceStyle == .dark ? Theme.dark : .light).canvas))
        }))
    }
}
