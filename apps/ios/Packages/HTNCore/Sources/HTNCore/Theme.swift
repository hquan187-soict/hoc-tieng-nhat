import Foundation

/// Values from apps/web/src/app.css, except `link`.
public struct Theme: Sendable {
    public let canvas: UInt32
    public let surface: UInt32
    public let text: UInt32
    public let muted: UInt32
    /// Borders that hold a shape, and thinner ones that only separate.
    public let line: UInt32
    public let thin: UInt32
    /// Tappable text. The web underlines links; iOS lists show them by colour.
    public let link: UInt32
    public let action: UInt32 = 0xF0C24B
    public let onAction: UInt32 = 0x2C211A
    public let lip: UInt32 = 0xA87A17
    /// Only for "you are here".
    public let here: UInt32 = 0xD8402F
    private let routes: [String: (fill: UInt32, text: UInt32, tint: UInt32)]

    public func route(_ level: String) -> (fill: UInt32, text: UInt32, tint: UInt32) { routes[level] ?? routes["N5"]! }

    public static let light = Theme(canvas: 0xF3EAD8, surface: 0xFFFAF0, text: 0x2C211A, muted: 0x6B5A4A, line: 0x7D6850, thin: 0xD5C4A6,
                                    link: 0x7E5708, routes: ["N5": (0x6AA417, 0x3F6A05, 0xE6EFCF), "N4": (0x35A0D3, 0x0C608A, 0xD9EBF2),
                                                             "N3": (0xEE7A22, 0xA24605, 0xFBE3CD)])
    public static let dark = Theme(canvas: 0x1D1A20, surface: 0x2A2630, text: 0xF5ECDD, muted: 0xC3B5A5, line: 0x6D6170, thin: 0x443C4A,
                                   link: 0xF0C24B, routes: ["N5": (0x6AA417, 0xB5DE6F, 0x2F3A24), "N4": (0x35A0D3, 0x86CDF0, 0x223745),
                                                            "N3": (0xEE7A22, 0xFFB27A, 0x45301F)])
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
