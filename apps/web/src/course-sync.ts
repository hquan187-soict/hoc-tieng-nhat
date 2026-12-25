import { isObject } from '@htn/contracts'
import type { WorkspaceState } from './workspace'

type Place = { lesson: number; held: number | null }
export type CourseChange = { key: string; value: boolean | Place; at: number }
export type CoursePage = { cursor: number; more: boolean; changes: CourseChange[] }
/** `at` holds the time of the newest value seen for each key, whichever device made it. */
export type CourseSync = { cursor: number; at: Record<string, number>; pending: Record<string, CourseChange> }

export const emptyCourseSync: CourseSync = { cursor: 0, at: {}, pending: {} }
/** Loses to any real choice. Used for choices older than syncing and for guessed lessons. */
export const OLDEST = 1
const known = 'known:'

export function addPending(sync: CourseSync, values: [key: string, value: CourseChange['value']][], now: number): CourseSync {
  const at = { ...sync.at }
  const pending = { ...sync.pending }
  for (const [key, value] of values) {
    // A clock behind the other device must not make the latest choice lose.
    at[key] = Math.max(now, (at[key] ?? 0) + 1)
    pending[key] = { key, value, at: at[key] }
  }
  return { ...sync, at, pending }
}

function place({ lesson, heldLesson }: WorkspaceState): Place | undefined {
  return lesson ? { lesson, held: heldLesson ?? null } : undefined
}

export function seedCourse(state: WorkspaceState): WorkspaceState {
  if (state.courseSync) return state
  const chosen = place(state)
  return { ...state, courseSync: addPending(emptyCourseSync, [
    ...Object.entries(state.marks).flatMap(([id, mark]): [string, boolean][] => mark.known ? [[known + id, true]] : []),
    ...chosen ? [['place', chosen] as [string, Place]] : [],
  ], OLDEST) }
}

/** Queues what the learner changed. A change that already set `courseSync` came from syncing and is left alone. */
export function recordCourse(prior: WorkspaceState, next: WorkspaceState, now: number): WorkspaceState {
  if (next.courseSync !== prior.courseSync) return next
  const values: [string, CourseChange['value']][] = []
  const chosen = place(next)
  if (chosen && (next.lesson !== prior.lesson || next.heldLesson !== prior.heldLesson)) values.push(['place', chosen])
  if (next.marks !== prior.marks) {
    for (const id of new Set([...Object.keys(prior.marks), ...Object.keys(next.marks)])) {
      const value = Boolean(next.marks[id]?.known)
      if (value !== Boolean(prior.marks[id]?.known)) values.push([known + id, value])
    }
  }
  return values.length ? { ...next, courseSync: addPending(seedCourse(prior).courseSync!, values, now) } : next
}

export function courseBatch({ courseSync = emptyCourseSync }: WorkspaceState) {
  const changes = Object.values(courseSync.pending)
    .sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1)).slice(0, 200)
  return { cursor: courseSync.cursor, changes }
}

export function applyCourse(state: WorkspaceState, page: CoursePage, sent: CourseChange[]): WorkspaceState {
  const sync = state.courseSync ?? emptyCourseSync
  const at = { ...sync.at }
  const pending = { ...sync.pending }
  const marks = { ...state.marks }
  let { lesson, heldLesson } = state
  const done = new Set<string>()
  for (const { key, at: time } of sent) {
    if (pending[key]?.at !== time) continue
    delete pending[key]
    done.add(key)
  }
  for (const { key, value, at: time } of page.changes) {
    // The server may have corrected the time of a choice this device just sent.
    if ((at[key] ?? 0) > time && !done.has(key)) continue
    at[key] = time
    delete pending[key]
    if (typeof value === 'boolean') marks[key.slice(known.length)] = { ...marks[key.slice(known.length)], known: value }
    else { lesson = value.lesson; heldLesson = value.held ?? undefined }
  }
  return { ...state, lesson, heldLesson, marks, courseSync: { cursor: page.cursor, at, pending } }
}

function isNumber(value: unknown): value is number { return Number.isSafeInteger(value) && Number(value) >= 0 }

function isChange(row: unknown): row is CourseChange {
  if (!isObject(row) || typeof row.key !== 'string' || !isNumber(row.at)) return false
  if (row.key.startsWith(known)) return typeof row.value === 'boolean'
  return row.key === 'place' && isObject(row.value) && isNumber(row.value.lesson)
    && (row.value.held === null || isNumber(row.value.held))
}

export function readCoursePage(value: unknown): CoursePage {
  if (!isObject(value) || !isNumber(value.cursor) || typeof value.more !== 'boolean' ||
      !Array.isArray(value.changes) || !value.changes.every(isChange)) throw new Error('Invalid course page')
  return { cursor: value.cursor, more: value.more, changes: value.changes }
}
