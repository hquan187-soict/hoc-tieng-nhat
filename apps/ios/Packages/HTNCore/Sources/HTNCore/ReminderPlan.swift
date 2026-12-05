import Foundation

public struct ReviewReminder: Equatable, Sendable {
    public enum Kind: String, Sendable { case learn, noon, knowledge, evening, bedtime }
    public let id: String
    public let time: Date
    public let kind: Kind
}

public enum ReminderPlan {
    public static func schedule(
        now: Date, calendar: Calendar, cap: Int = 4, knowledge: Bool = false,
        completedToday: Bool = false, quietStart: Int = 22 * 60 + 30, quietEnd: Int = 7 * 60
    ) -> [ReviewReminder] {
        let priority: [(ReviewReminder.Kind, Int)] = [
            (.bedtime, 21 * 60 + 30), (.learn, 8 * 60 + 30), (.knowledge, 16 * 60 + 30),
            (.noon, 12 * 60 + 30), (.evening, 18 * 60 + 30),
        ]
        return (0..<7).flatMap { offset -> [ReviewReminder] in
            guard let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: now)) else { return [] }
            let parts = calendar.dateComponents([.year, .month, .day], from: day)
            let chosen = priority.compactMap { kind, minute -> ReviewReminder? in
                let quiet = quietStart < quietEnd ? minute >= quietStart && minute < quietEnd
                    : quietStart > quietEnd && (minute >= quietStart || minute < quietEnd)
                guard !quiet, kind != .knowledge || knowledge,
                      offset != 0 || !completedToday || kind == .bedtime,
                      let slot = calendar.date(bySettingHour: minute / 60, minute: minute % 60,
                                               second: 0, of: day, matchingPolicy: .strict),
                      calendar.isDate(slot, inSameDayAs: day) else { return nil }
                return ReviewReminder(id: "htn-reminder-\(parts.year!)-\(parts.month!)-\(parts.day!)-\(kind.rawValue)",
                                      time: slot, kind: kind)
            }.prefix(min(5, max(0, cap)))
            return chosen.filter { $0.time > now }.sorted { $0.time < $1.time }
        }
    }
}

public enum OfflineDestination: Equatable, Sendable {
    case today, review, bedtime, starter
    public static func parse(_ url: URL) -> Self? {
        guard url.scheme == "htn", url.user == nil, url.password == nil, url.port == nil,
              url.query == nil, url.fragment == nil else { return nil }
        switch (url.host, url.path) {
        case ("learn", "/today"): return .today
        case ("review", "/quick"): return .review
        case ("review", "/bedtime"): return .bedtime
        case ("knowledge", "/offline-starter"): return .starter
        default: return nil
        }
    }
}

public struct PlaybackTimer: Sendable {
    public private(set) var deadline: Date?
    private var interruptedPlaying = false

    public init() {}

    public mutating func start(minutes: Int, now: Date) {
        guard (5...60).contains(minutes) else { return }
        deadline = now.addingTimeInterval(Double(minutes * 60))
    }

    public func permits(at now: Date) -> Bool { deadline.map { now < $0 } ?? true }
    public mutating func cancel() { deadline = nil; interruptedPlaying = false }
    public mutating func park(wasPlaying: Bool) { interruptedPlaying = wasPlaying }

    public mutating func resume(at now: Date, systemAllows: Bool) -> Bool {
        defer { interruptedPlaying = false }
        return interruptedPlaying && systemAllows && permits(at: now)
    }
}
