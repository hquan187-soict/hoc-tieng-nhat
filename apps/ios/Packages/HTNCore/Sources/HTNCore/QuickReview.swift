import Foundation

public struct QuickReview: Codable, Equatable, Sendable {
    public let id: UUID
    public let minutes: Int
    public let version: Int
    public let cards: [String]
    public internal(set) var position = 0
    public internal(set) var activeSeconds = 0
    public internal(set) var revealed = false
    public internal(set) var eventId = UUID()
    public internal(set) var ratings: [Int]?
    public static func swipeRating(x: Double, y: Double) -> Int? {
        guard max(abs(x), abs(y)) >= 64 else { return nil }
        return abs(x) > abs(y) ? (x > 0 ? 3 : 1) : (y > 0 ? 2 : 4)
    }
    public internal(set) var finished = false

    init(minutes: Int, version: Int, cards: [String]) {
        self.id = UUID()
        self.minutes = minutes
        self.version = version
        self.cards = cards
    }

    public var revision: String? { finished || !cards.indices.contains(position) ? nil : cards[position] }
}
