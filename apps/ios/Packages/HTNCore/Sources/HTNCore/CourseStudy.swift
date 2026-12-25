import Foundation

/// Everything the lesson screens show, worked out once per change instead of once per screen.
public struct CourseStudy: Sendable {
    /// Seven words or kanji and one grammar point a day. The web's own limit is not shared between devices.
    public static let newCap = 8

    public let lessons: [CourseLesson]
    public let progress: CourseProgress
    public let lesson: CourseLesson?
    public let held: CourseLesson?
    public let days: CourseDays

    /// Nil when the pack has no lessons.
    public init?(pack: KnowledgePack?, units: [MemoryProjection.Unit], choices: CourseChoices, now: Date, calendar: Calendar) {
        guard let pack, let lessons = pack.lessons else { return nil }
        self.lessons = lessons
        progress = Course.progress(pack.entries, units, known: choices.known)
        lesson = Course.current(lessons, progress, chosen: choices.place.lesson)
        held = Course.held(lessons, progress, held: choices.place.held, current: lesson?.n)
        days = CourseDays.make(lessons: lessons, entries: pack.entries, units: units, progress: progress, lesson: lesson,
                               newCap: Self.newCap, now: now, calendar: calendar)
    }

    public func percent(_ level: String) -> Int {
        Course.percent(lessons.filter { $0.level == level }.flatMap(\.items), progress.learned)
    }
}
