import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { addPending, OLDEST, seedCourse } from './course-sync'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import type { WorkspaceState } from './workspace'

export type Lesson = { n: number; level: Level; title: string; ja: string; items: string[] }
/** Keys are entry ids. */
export type Progress = { learned: Set<string>; firstAt: Map<string, number> }

function isLesson(value: unknown): value is Lesson {
  if (typeof value !== 'object' || value === null) return false
  const { n, level, title, ja, items } = value as Record<string, unknown>
  return Number.isInteger(n) && Number(n) > 0 && levels.some((item) => item === level) &&
    typeof title === 'string' && typeof ja === 'string' &&
    Array.isArray(items) && items.every((item) => typeof item === 'string')
}

export function readCourse(value: unknown, entries: ContentEntry[]): Lesson[] | undefined {
  const lessons: unknown = (value as { lessons?: unknown } | undefined)?.lessons
  if (!Array.isArray(lessons) || !lessons.length || !lessons.every(isLesson) ||
      new Set(lessons.map(({ n }) => n)).size !== lessons.length) return undefined
  const known = new Set(entries.map(({ id }) => id))
  return lessons.map((lesson) => ({ ...lesson, items: lesson.items.filter((id) => known.has(id)) }))
    .sort((a, b) => a.n - b.n)
}

export function readProgress(entries: ContentEntry[], units: MemoryProjection['units'], marks: WorkspaceState['marks']): Progress {
  const learned = new Set<string>()
  const firstAt = new Map<string, number>()
  const byId = new Map(units.map((unit) => [unit.memoryUnitId, unit]))
  for (const { id, senses } of entries) {
    const times = senses.flatMap(({ unitId }) => byId.get(unitId)?.history.find(({ applied }) => applied)?.atMs ?? [])
    if (times.length) firstAt.set(id, Math.min(...times))
    if (times.length || marks[id]?.known) learned.add(id)
  }
  return { learned, firstAt }
}

export function percent(items: string[], learned: ReadonlySet<string>) {
  return items.length ? Math.floor(items.filter((id) => learned.has(id)).length * 100 / items.length) : 0
}

function finished({ items }: Lesson, { learned }: Progress) {
  return items.every((id) => learned.has(id))
}

export function currentLesson(course: Lesson[], progress: Progress, chosen?: number): Lesson | undefined {
  let from = course.findIndex(({ n }) => n === chosen)
  if (from < 0) {
    const newest = [...progress.firstAt].reduce<[string, number] | undefined>((best, row) => best && best[1] >= row[1] ? best : row, undefined)
    from = Math.max(0, course.findIndex(({ items }) => newest && items.includes(newest[0])))
  }
  return [...course.slice(from), ...course.slice(0, from)].find((lesson) => !finished(lesson, progress))
}

export function heldLesson(course: Lesson[], progress: Progress, held?: number, current?: number): Lesson | undefined {
  return course.find((lesson) => lesson.n === held && held !== current && !finished(lesson, progress))
}

export function jumpTo(state: WorkspaceState, course: Lesson[], progress: Progress, n: number): WorkspaceState {
  const target = course.find((lesson) => lesson.n === n)
  if (!target || finished(target, progress)) return state
  const leaving = currentLesson(course, progress, state.lesson)
  const started = leaving && leaving.n !== n &&
    (course.some((lesson) => lesson.n === state.lesson) || leaving.items.some((id) => progress.learned.has(id)))
  const held = heldLesson(course, progress, state.heldLesson)?.n ?? (started ? leaving.n : undefined)
  return { ...state, lesson: n, level: target.level, heldLesson: held === n ? undefined : held }
}

/** Fixes the guessed lesson in place, so new items from elsewhere cannot move the learner. */
export function pinLesson(state: WorkspaceState, course: Lesson[] = [], current?: Lesson): WorkspaceState {
  if (!current || course.some(({ n }) => n === state.lesson)) return state
  const pinned = { ...state, lesson: current.n }
  const sync = seedCourse(state).courseSync!
  // A guess is not a choice: it never replaces what another device chose.
  return sync.at.place ? pinned : { ...pinned, courseSync: addPending(sync, [['place', { lesson: current.n, held: state.heldLesson ?? null }]], OLDEST) }
}

export function markLesson(state: WorkspaceState, lesson: Lesson, known: boolean): WorkspaceState {
  return { ...state, marks: { ...state.marks,
    ...Object.fromEntries(lesson.items.map((id) => [id, { ...state.marks[id], known }])) } }
}
