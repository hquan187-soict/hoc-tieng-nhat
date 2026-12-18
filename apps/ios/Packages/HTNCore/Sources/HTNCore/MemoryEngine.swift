import Foundation
import FSRS

public struct MemoryProjection: Codable, Sendable {
    public struct Config: Codable, Sendable {
        public let id: String
        public let retention: Double
        public let weights: [Double]?
    }

    public struct CardView: Codable, Equatable, Sendable {
        public let dueMs: Int64
        public let state: Int
        public let learningStep: Int
        public let stability: Double
        public let difficulty: Double
        public let reps: Int
        public let lapses: Int

        init(_ card: Card) {
            dueMs = Int64((card.due.timeIntervalSince1970 * 1000).rounded())
            state = card.state.rawValue
            learningStep = card.learningSteps
            stability = card.stability
            difficulty = card.difficulty
            reps = card.reps
            lapses = card.lapses
        }
    }

    public struct History: Codable, Sendable {
        public let eventId: String
        public let mode: SyncReviewEvent.Mode
        public let outcome: SyncReviewEvent.Outcome
        public let occurredAt: String
        public let atMs: Int64?
        public let applied: Bool
        public let invalidated: String?
        public let pending: Bool
    }

    public struct Confusion: Codable, Sendable {
        public let memoryUnitId: String
        public let count: Int
        public let lastAtMs: Int64
    }

    public struct Evidence: Codable, Sendable {
        public let opportunities: Int
        public let assisted: Int
        public let incorrect: Int
        public let recognition: Int
        public let confusions: [Confusion]
        public let rehabilitation: String?
    }

    public struct Preview: Codable, Sendable {
        public let rating: Int
        public let dueMs: Int64
    }

    public struct Unit: Codable, Sendable {
        public let memoryUnitId: String
        public let card: CardView?
        public let lastAtMs: Int64?
        public let history: [History]
        public let evidence: Evidence
        public let preview: [Preview]
    }

    public let config: Config
    public let units: [Unit]
}

public enum MemoryEngine {
    public static let defaultConfigId = "00000000-0000-4000-8000-000000000006"
    public static let defaultRetention = 0.9
    public static let primaryRatings = [1, 3]
    public static let allRatings = [1, 2, 3, 4]
    private static let defaultConfig = MemoryProjection.Config(id: defaultConfigId, retention: defaultRetention, weights: nil)
    private static let weightRanges: [ClosedRange<Double>] = [
        0.001...100, 0.001...100, 0.001...100, 0.001...100, 1...10, 0.001...4, 0.001...4, 0.001...0.75,
        0...4.5, 0...0.8, 0.001...3.5, 0.001...5, 0.001...0.25, 0.001...0.9, 0...4, 0...1, 1...6,
        0...2, 0...2, 0.01...0.8, 0.1...0.8,
    ]

    public static func validRetention(_ retention: Double) -> Bool {
        (0.7...0.97).contains(retention) && (retention * 100).rounded() / 100 == retention
    }

    public static func validWeights(_ weights: [Double]) -> Bool {
        weights.count == weightRanges.count && zip(weightRanges, weights).allSatisfy { range, weight in range.contains(weight) }
    }

    static func scheduler(retention: Double = defaultRetention, weights: [Double] = FSRSDefaults.defaultWv6) -> FSRS {
        FSRS(parameters: .init(requestRetention: retention, maximumInterval: 36_500, w: weights,
                               enableFuzz: false, enableShortTerm: true, learningSteps: ["1m", "10m"],
                               relearningSteps: ["10m"]))
    }

    private struct Input {
        let id: String
        let event: SyncReviewEvent
        let atMs: Int64?
        let pending: Bool
    }

    private static func ratedRecall(_ event: SyncReviewEvent) -> Rating? {
        guard event.mode ?? .recall == .recall, let rating = event.rating else { return nil }
        switch (event.outcome, rating) {
        case (.correctIndependent, 2...4), (.incorrect, 1): return Rating(rawValue: rating)
        default: return nil
        }
    }

    public static func firstPreview(config: MemoryProjection.Config?, now: Date) throws -> [MemoryProjection.Preview] {
        let settings = config ?? defaultConfig
        let fsrs = scheduler(retention: settings.retention, weights: settings.weights ?? FSRSDefaults.defaultWv6)
        let card = FSRSDefaults().createEmptyCard(now: now)
        return try preview(fsrs, card, now)
    }

    private static func preview(_ fsrs: FSRS, _ card: Card, _ now: Date) throws -> [MemoryProjection.Preview] {
        return try allRatings.compactMap { raw in
            guard let rating = Rating(rawValue: raw) else { return nil }
            let result = try fsrs.next(card: card, now: now, grade: rating).card
            return .init(rating: raw, dueMs: Int64((result.due.timeIntervalSince1970 * 1000).rounded()))
        }
    }

    public static func replay(_ journal: [SyncJournalEntry], pending: [SyncReviewEvent] = [],
                              previewAtMs: Int64? = nil) throws -> MemoryProjection {
        var config = defaultConfig
        var configs = [config.id: config]
        var excluded: [String: String] = [:]
        var inputs: [String: Input] = [:]
        for entry in journal {
            let change = entry.change
            switch change.type {
            case "scheduler.configured":
                if let id = change.configId?.lowercased(), let retention = change.retention, validRetention(retention) {
                    config = .init(id: id, retention: retention, weights: change.weights)
                    configs[id] = config
                }
            case "review.invalidated":
                if let id = change.targetEventId?.lowercased() { excluded[id] = change.reason }
            case "review.completed":
                if let event = change.event {
                    let id = event.eventId.lowercased()
                    inputs[id] = Input(id: id, event: event, atMs: change.clockSkew == "future" ? change.effectiveAtMs : event.occurredAtMs,
                                       pending: false)
                }
            default: break
            }
        }
        for event in pending {
            let id = event.eventId.lowercased()
            if inputs[id] == nil { inputs[id] = Input(id: id, event: event, atMs: event.occurredAtMs, pending: true) }
        }

        let ordered = inputs.values.sorted {
            let a = $0.atMs ?? Int64.max
            let b = $1.atMs ?? Int64.max
            return a == b ? $0.id < $1.id : a < b
        }
        let groups = Dictionary(grouping: ordered, by: { $0.event.memoryUnitId })
        var schedulers: [String: FSRS] = [:]
        func cached(_ settings: MemoryProjection.Config) -> FSRS {
            if let existing = schedulers[settings.id] { return existing }
            let value = scheduler(retention: settings.retention, weights: settings.weights ?? FSRSDefaults.defaultWv6)
            schedulers[settings.id] = value
            return value
        }

        let units = try groups.sorted { $0.key < $1.key }.map { unit, group -> MemoryProjection.Unit in
            var card: Card?
            var lastAtMs: Int64?
            var opportunities = 0
            var assisted = 0
            var incorrect = 0
            var recognition = 0
            var confusions: [String: MemoryProjection.Confusion] = [:]
            let history = try group.map { input -> MemoryProjection.History in
                let event = input.event
                let reason = excluded[input.id]
                let mode = event.mode ?? .recall
                var applied = false
                if reason == nil, let atMs = input.atMs {
                    if mode == .recognition { recognition += 1 }
                    if mode == .recall && [.correctIndependent, .correctAssisted, .incorrect].contains(event.outcome) {
                        opportunities += 1
                        if event.outcome == .correctAssisted { assisted += 1 }
                        if event.outcome == .incorrect {
                            incorrect += 1
                            if let target = event.confusedWithUnitId {
                                confusions[target] = .init(memoryUnitId: target, count: (confusions[target]?.count ?? 0) + 1,
                                                           lastAtMs: atMs)
                            }
                        }
                    }
                    let settings = configs[event.schedulerConfigId.lowercased()] ?? (event.mode == nil ? defaultConfig : nil)
                    if let settings, let rating = ratedRecall(event) {
                        let fsrs = cached(settings)
                        let date = Date(timeIntervalSince1970: Double(atMs) / 1000)
                        card = try fsrs.next(card: card ?? FSRSDefaults().createEmptyCard(now: date), now: date, grade: rating).card
                        lastAtMs = atMs
                        applied = true
                    }
                }
                return .init(eventId: input.id, mode: mode, outcome: event.outcome, occurredAt: event.occurredAt,
                             atMs: input.atMs, applied: applied, invalidated: reason, pending: input.pending)
            }
            let pairs = confusions.values.sorted {
                if $0.count != $1.count { return $0.count > $1.count }
                if $0.lastAtMs != $1.lastAtMs { return $0.lastAtMs > $1.lastAtMs }
                return $0.memoryUnitId < $1.memoryUnitId
            }
            let rehabilitation = !pairs.isEmpty ? "compare" : assisted > 0 ? "unaided_recall" : incorrect > 0 ? "recall_practice" : nil
            let evidence = MemoryProjection.Evidence(opportunities: opportunities, assisted: assisted, incorrect: incorrect,
                                                      recognition: recognition, confusions: pairs, rehabilitation: rehabilitation)
            let preview = try previewAtMs.map { at -> [MemoryProjection.Preview] in
                let now = Date(timeIntervalSince1970: Double(max(at, lastAtMs ?? 0)) / 1000)
                let fsrs = cached(config)
                let previous = card ?? FSRSDefaults().createEmptyCard(now: now)
                return try Self.preview(fsrs, previous, now)
            } ?? []
            return .init(memoryUnitId: unit, card: card.map(MemoryProjection.CardView.init), lastAtMs: lastAtMs,
                         history: history, evidence: evidence, preview: preview)
        }
        return .init(config: config, units: units)
    }
}
