import HTNCore
import SwiftUI
import UserNotifications

@MainActor
final class OfflineDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate, ObservableObject {
    @Published private(set) var destination: URL?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        let link = (response.notification.request.content.userInfo["link"] as? String).flatMap(URL.init(string:))
        // UIKit updates the scene on the thread that calls the completion handler.
        DispatchQueue.main.async {
            self.destination = link
            completionHandler()
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void
    ) {
        DispatchQueue.main.async { completionHandler([.banner, .list]) }
    }
}

@MainActor
final class LocalReminders: ObservableObject {
    @Published private(set) var enabled = UserDefaults.standard.bool(forKey: "htn-reminders-enabled")
    @Published private(set) var knowledge = UserDefaults.standard.bool(forKey: "htn-reminders-knowledge")
    @Published private(set) var message = ""
    private let center = UNUserNotificationCenter.current()
    private var currentTask: Task<Void, Never>?

    func enable(_ value: Bool, completion: Date?) async {
        if value {
            enabled = (try? await center.requestAuthorization(options: [.alert])) == true
            if !enabled { message = "Chưa có quyền thông báo. Có thể đổi trong Cài đặt iPhone." }
        } else {
            enabled = false
            message = ""
        }
        UserDefaults.standard.set(enabled, forKey: "htn-reminders-enabled")
        refresh(completion: completion)
    }

    func setKnowledge(_ value: Bool, completion: Date?) {
        knowledge = value
        UserDefaults.standard.set(value, forKey: "htn-reminders-knowledge")
        refresh(completion: completion)
    }

    func refresh(completion: Date?) {
        let previous = currentTask
        previous?.cancel()
        currentTask = Task {
            await previous?.value
            guard !Task.isCancelled else { return }
            let settings = await center.notificationSettings()
            let pending = await center.pendingNotificationRequests()
            guard !Task.isCancelled else { return }
            let ids = pending.map(\.identifier).filter { $0.hasPrefix("htn-reminder-") }
            guard enabled, [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus) else {
                center.removePendingNotificationRequests(withIdentifiers: ids)
                if enabled { message = "Thông báo hiện bị tắt trong Cài đặt iPhone." }
                return
            }
            let calendar = Calendar.autoupdatingCurrent
            let planned = ReminderPlan.schedule(now: .now, calendar: calendar, knowledge: knowledge,
                                                completedToday: completion.map(calendar.isDateInToday) ?? false)
            let activeIDs = Set(planned.map(\.id))
            center.removePendingNotificationRequests(withIdentifiers: ids.filter { !activeIDs.contains($0) })
            do {
                for reminder in planned {
                    try Task.checkCancellation()
                    var time = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: reminder.time)
                    time.timeZone = calendar.timeZone
                    try await center.add(UNNotificationRequest(identifier: reminder.id, content: content(for: reminder.kind),
                                                               trigger: UNCalendarNotificationTrigger(dateMatching: time, repeats: false)))
                }
                try Task.checkCancellation()
                message = "Đã lên lịch tối đa 4 thông báo mỗi ngày, gồm Bedtime."
            } catch {
                if !Task.isCancelled { message = "Chưa cập nhật được lịch thông báo." }
            }
        }
    }

    private func content(for kind: ReviewReminder.Kind) -> UNMutableNotificationContent {
        let value = UNMutableNotificationContent()
        value.title = switch kind {
        case .learn: "Đến giờ học"
        case .noon, .evening: "Ôn lại một lượt"
        case .knowledge: "Câu hỏi hôm nay"
        case .bedtime: "Bedtime"
        }
        value.body = switch kind {
        case .bedtime: "Ôn nhẹ trong 1 phút trước khi ngủ."
        case .knowledge: "架空猫 nghĩa là gì?"
        default: "Mở Học Tiếng Nhật để tiếp tục."
        }
        let link: String = switch kind {
        case .learn: "htn://learn/today"
        case .noon, .evening: "htn://review/quick"
        case .knowledge: "htn://knowledge/offline-starter"
        case .bedtime: "htn://review/bedtime"
        }
        value.userInfo = ["link": link]
        return value
    }

    #if DEBUG
    func previewBedtime() async {
        guard enabled else { return }
        do {
            try await center.add(UNNotificationRequest(identifier: "htn-bedtime-preview", content: content(for: .bedtime),
                trigger: UNTimeIntervalNotificationTrigger(timeInterval: 15, repeats: false)))
            message = "Thông báo Bedtime thử sẽ tới sau 15 giây."
        } catch { message = "Chưa xếp được thông báo thử." }
    }
    #endif
}

struct ReminderSettings: View {
    @ObservedObject var reminders: LocalReminders
    let completed: Date?
    var body: some View {
        Section("Thông báo") {
            Toggle("Nhắc học và Bedtime", isOn: Binding(get: { reminders.enabled }, set: { value in
                Task { await reminders.enable(value, completion: completed) }
            }))
            Toggle("Câu hỏi kiến thức", isOn: Binding(get: { reminders.knowledge }, set: { value in
                reminders.setKnowledge(value, completion: completed)
            })).disabled(!reminders.enabled)
            if reminders.enabled {
                Text("Giờ yên lặng 22:30–07:00 · Bedtime 21:30").foregroundStyle(Paper.muted)
                #if DEBUG
                Button("Thử thông báo Bedtime") { Task { await reminders.previewBedtime() } }
                #endif
            }
            if !reminders.message.isEmpty { Text(reminders.message).foregroundStyle(Paper.muted) }
        }
    }
}
