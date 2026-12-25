import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { addPending, OLDEST, seedCourse } from './course-sync'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import type { WorkspaceState } from './workspace'

/** One place in the mini test. Each place holds a few interchangeable questions, made and checked when the content is built. */
export type Slot =
  | { k: 'words'; ids: string[] } | { k: 'pictures'; ids: string[] }
  /** The right reading first, then the wrong ones. */
  | { k: 'reading'; id: string; o: string[] }
  /** Wrong choices only. The right one is the part in braces in `ruby[id]`. */
  | { k: 'blank'; id: string; o: string[] }
  | { k: 'type'; id: string } | { k: 'order'; id: string } | { k: 'listen'; id: string }
export type Lesson = { n: number; level: Level; title: string; ja: string; items: string[]; listening?: string[]; test?: Slot[][] }
/** Readings and pictures that the content packs have no room for. Keys are entry or listening ids. */
export type Extras = { ruby: Record<string, string>; pictures: Record<string, string> }
/** Keys are entry ids. */
export type Progress = { learned: Set<string>; firstAt: Map<string, number> }

function isLesson(value: unknown): value is Lesson {
  if (typeof value !== 'object' || value === null) return false
  const { n, level, title, ja, items } = value as Record<string, unknown>
  return Number.isInteger(n) && Number(n) > 0 && levels.some((item) => item === level) &&
    typeof title === 'string' && typeof ja === 'string' &&
    Array.isArray(items) && items.every((item) => typeof item === 'string')
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

function isSlot(value: unknown): value is Slot {
  if (typeof value !== 'object' || value === null) return false
  const { k, id, ids, o } = value as Record<string, unknown>
  if (k === 'words' || k === 'pictures') return strings(ids)
  return typeof id === 'string' && (k === 'type' || k === 'order' || k === 'listen' || (k === 'reading' || k === 'blank') && strings(o))
}

function table(value: unknown): Record<string, string> {
  return typeof value === 'object' && value !== null && Object.values(value).every((item) => typeof item === 'string')
    ? value as Record<string, string> : {}
}

export function readExtras(value: unknown): Extras {
  const { ruby, pictures } = (value ?? {}) as Record<string, unknown>
  return { ruby: table(ruby), pictures: table(pictures) }
}

export function readCourse(value: unknown, entries: ContentEntry[]): Lesson[] | undefined {
  const lessons: unknown = (value as { lessons?: unknown } | undefined)?.lessons
  if (!Array.isArray(lessons) || !lessons.length || !lessons.every(isLesson) ||
      new Set(lessons.map(({ n }) => n)).size !== lessons.length) return undefined
  const known = new Set(entries.map(({ id }) => id))
  // Older content has no listening or test. The lesson then opens without them.
  return lessons.map((lesson) => ({ ...lesson, items: lesson.items.filter((id) => known.has(id)),
    listening: strings(lesson.listening) ? lesson.listening : undefined,
    test: Array.isArray(lesson.test) && lesson.test.every((slot) => Array.isArray(slot) && slot.every(isSlot)) ? lesson.test : undefined }))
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

/** Stamps and heard clips share the "known" marks, so they reach every device without a new kind of record. */
export const stampKey = (n: number) => 'ga-' + n

export function stampDate(state: WorkspaceState, n: number): Date | undefined {
  if (!state.marks[stampKey(n)]?.known) return undefined
  return new Date(state.courseSync?.at['known:' + stampKey(n)] ?? 0)
}

/** Sets a mark once. Setting it again would move the date of a stamp. */
export function setMark(state: WorkspaceState, id: string): WorkspaceState {
  return state.marks[id]?.known ? state : { ...state, marks: { ...state.marks, [id]: { ...state.marks[id], known: true } } }
}
