//
//  BasicSchedulerV6.swift
//
//  v6 BasicScheduler. Mirrors ts-fsrs's basic_scheduler.ts: delegates state
//  transitions to algorithm.nextState and applies configurable
//  learning/relearning steps via basicLearningStepsStrategy.
//

import Foundation

class BasicSchedulerV6: AbstractScheduler {

    /// Compute the next memory state via `algorithm.nextState`. v6's
    /// `nextState` handles the new-card init, manual-rating short-circuit,
    /// short-term path, again-clamp, and recall path internally — keeping
    /// the scheduler thin. Propagates `FSRSError(.invalidDeltaT)` /
    /// `.invalidParam` so callers see invalid clock skew or corrupted card
    /// state instead of silently scheduling against stale numbers.
    private func nextDs(t: Double, grade: Rating) throws -> Card {
        var card = current.newCard
        let memoryState = FSRSState(stability: current.stability, difficulty: current.difficulty)
        let nextState = try algorithm.nextState(memoryState: memoryState, t: t, g: grade)
        card.difficulty = nextState.difficulty
        card.stability = nextState.stability
        return card
    }

    override func newState(grade: Rating) throws -> RecordLogItem {
        try schedule(grade, learningState: .learning)
    }

    override func learningState(grade: Rating) throws -> RecordLogItem {
        try schedule(grade, learningState: last.state)
    }

    override func reviewState(grade: Rating) throws -> RecordLogItem {
        try schedule(grade, learningState: .relearning)
    }

    private func schedule(_ grade: Rating, learningState: CardState) throws -> RecordLogItem {
        if let item = next[grade] { return item }
        let stepInfo = try basicLearningStepsStrategy(
            params: algorithm.parameters, state: current.state, curStep: current.learningSteps
        )
        var card = try nextDs(t: current.elapsedDays, grade: grade)
        let day = 86_400.0
        let maximum = algorithm.parameters.maximumInterval * day
        var delay = 0.0
        var previousCandidate = 0.0
        // Match the pinned TS v6 monotonic interval policy across all card states.
        for rating in [Rating.again, .hard, .good, .easy].prefix(grade.rawValue) {
            let candidate: Double
            if let step = stepInfo[rating], step.scheduledMinutes > 0 {
                candidate = (step.scheduledMinutes * 60).rounded()
            } else {
                let memory = rating == grade ? card : try nextDs(t: current.elapsedDays, grade: rating)
                candidate = Double(algorithm.nextInterval(s: memory.stability, elapsedDays: current.elapsedDays, seed: seed)) * day
            }
            if candidate >= day {
                delay = min(max(candidate, delay >= day ? delay + day : 0), maximum)
            } else if delay < day {
                if delay > 0 && candidate >= previousCandidate && candidate <= delay {
                    delay += 1
                } else {
                    delay = max(delay, candidate)
                }
            }
            previousCandidate = candidate
        }
        card.learningSteps = delay < day ? stepInfo[grade]?.nextStep ?? 0 : 0
        card.scheduledDays = floor(delay / day)
        card.state = delay < day ? learningState : .review
        card.due = reviewTime.addingTimeInterval(delay)
        if last.state == .review && grade == .again { card.lapses += 1 }
        let item = RecordLogItem(card: card, log: buildLog(rating: grade))
        next[grade] = item
        return item
    }
}
