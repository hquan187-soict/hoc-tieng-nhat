import CryptoKit
import Foundation

extension Exercise {
    public var isTextChoice: Bool {
        recording == nil && question.audio == nil && question.choices != nil &&
            (question.kind == .context || question.kind == .pair)
    }
}

// Account-local only. Never part of SyncReviewEvent or a review batch.
public struct LocalExamChoice: Codable, Equatable, Sendable {
    enum Response: Codable, Equatable, Sendable {
        case selected(Int)
        case skipped
    }

    public let eventID: String
    public let version: Int
    public let revision: String
    public let unit: String
    public let occurredAt: String
    public let outcome: SyncReviewEvent.Outcome
    let digest: Data
    let response: Response

    private static func fingerprint(_ exercise: Exercise, _ choices: [String]) throws -> Data {
        let bytes = try JSONEncoder().encode([[exercise.prompt], choices, exercise.question.answers])
        return Data(SHA256.hash(data: bytes))
    }

    public init(event: SyncReviewEvent, exercise: Exercise, answer: String) throws {
        guard exercise.isTextChoice, let choices = exercise.question.choices,
              event.questionRevisionId == exercise.id, event.contentVersion == exercise.version,
              event.memoryUnitId == exercise.question.unitId, event.mode == .recognition,
              event.rating == nil, UUID(uuidString: event.eventId) != nil, event.occurredAtMs != nil
        else { throw SyncStoreError.invalidEvent }
        eventID = event.eventId.lowercased()
        version = exercise.version
        revision = exercise.id
        unit = exercise.question.unitId
        occurredAt = event.occurredAt
        outcome = event.outcome
        digest = try Self.fingerprint(exercise, choices)
        if outcome == .skipped && answer.isEmpty {
            response = .skipped
        } else {
            guard let index = choices.firstIndex(of: answer), !answer.isEmpty,
                  outcome == exercise.grade(answer, hints: 0) else { throw SyncStoreError.invalidEvent }
            response = .selected(index)
        }
    }

    public func matches(_ event: SyncReviewEvent) -> Bool {
        eventID == event.eventId.lowercased() && revision == event.questionRevisionId &&
            unit == event.memoryUnitId && version == event.contentVersion && outcome == event.outcome &&
            occurredAt == event.occurredAt && event.mode == .recognition && event.rating == nil
    }

    public func answer(in exercise: Exercise) -> String? {
        guard exercise.isTextChoice, version == exercise.version, revision == exercise.id,
              unit == exercise.question.unitId, let choices = exercise.question.choices,
              digest == (try? Self.fingerprint(exercise, choices)),
              case .selected(let index) = response, choices.indices.contains(index) else { return nil }
        return choices[index]
    }
}
