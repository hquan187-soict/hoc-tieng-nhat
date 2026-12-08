import Foundation

public struct StudyForecast: Sendable {
    public let days: Int
    public let count: Int

    public static func workload(due: [Int64], now: Date = .now, calendar: Calendar = .current) -> [StudyForecast] {
        let start = calendar.startOfDay(for: now)
        return [7, 14, 30, 90].compactMap { days in
            guard let end = calendar.date(byAdding: .day, value: days, to: start) else { return nil }
            let endMs = Int64((end.timeIntervalSince1970 * 1000).rounded())
            return StudyForecast(days: days, count: due.count { $0 < endMs })
        }
    }
}
