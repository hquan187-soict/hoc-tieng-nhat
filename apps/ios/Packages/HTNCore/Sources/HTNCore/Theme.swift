import Foundation

public struct Theme: Sendable {
    public let canvas: UInt32
    public let text: UInt32
    public let muted: UInt32
    public let action: UInt32
    public let onAction: UInt32

    public static let light = Theme(canvas: 0xF2F7FD, text: 0x192E47, muted: 0x485E74, action: 0x2466B3, onAction: 0xFFFFFF)
    public static let dark = Theme(canvas: 0x171A18, text: 0xF1F4EE, muted: 0xB9C4BB, action: 0xC5D6C5, onAction: 0x17251C)
}

public struct DailyProgress: Equatable {
    public let done: Int
    public let streak: Int
    public let due: Int
    public let day: Date

    public init(_ projection: MemoryProjection?, now: Date = .now, calendar: Calendar = .current) {
        let units = projection?.units ?? []
        let ms = Int64(now.timeIntervalSince1970 * 1000)
        due = units.filter { ($0.card?.dueMs ?? .max) <= ms }.count
        let dates = units.flatMap(\.history).compactMap { row -> Date? in
            guard row.mode == .recall, row.invalidated == nil, let time = row.atMs, time <= ms else { return nil }
            return calendar.startOfDay(for: Date(timeIntervalSince1970: Double(time) / 1000))
        }
        let today = calendar.startOfDay(for: now)
        day = today
        done = dates.filter { $0 == today }.count
        let days = Set(dates)
        var count = 0
        var cursor = done > 0 ? today : calendar.date(byAdding: .day, value: -1, to: today)
        while let date = cursor, days.contains(date) {
            count += 1
            cursor = calendar.date(byAdding: .day, value: -1, to: date)
        }
        streak = count
    }
}
