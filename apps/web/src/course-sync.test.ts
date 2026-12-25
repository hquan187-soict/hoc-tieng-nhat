import { expect, test } from 'vitest'
import { markLesson } from './course'
import { lesson } from './course-sample'
import { applyCourse, courseBatch, emptyCourseSync, readCoursePage, recordCourse, seedCourse } from './course-sync'
import type { CourseChange, CoursePage } from './course-sync'
import { emptyWorkspace } from './workspace'
import type { WorkspaceState } from './workspace'

const base: WorkspaceState = { ...emptyWorkspace(), courseSync: emptyCourseSync }
const page = (changes: CourseChange[], cursor = 1): CoursePage => ({ cursor, more: false, changes })
const change = (state: WorkspaceState, edit: Partial<WorkspaceState>, now: number) => recordCourse(state, { ...state, ...edit }, now)
const sent = (state: WorkspaceState) => courseBatch(state).changes

test('records the place as one choice and each marked item as its own', () => {
  expect(sent(change(base, { lesson: 14 }, 50))).toEqual([{ key: 'place', value: { lesson: 14, held: null }, at: 50 }])
  expect(sent(change(base, { lesson: 26, heldLesson: 14 }, 50))).toEqual([{ key: 'place', value: { lesson: 26, held: 14 }, at: 50 }])
  const marked = recordCourse(base, markLesson(base, lesson(1, 'N5', ['b', 'a', 'c']), true), 60)
  expect(sent(marked)).toEqual(['a', 'b', 'c'].map((id) => ({ key: 'known:' + id, value: true, at: 60 })))
  expect(sent(change(marked, { marks: { ...marked.marks, a: { known: false } } }, 70)))
    .toContainEqual({ key: 'known:a', value: false, at: 70 })
})

test('leaves out what is not shared between devices', () => {
  expect(change(base, { marks: { a: { tags: ['x'] }, b: { known: false } }, level: 'N3', width: 70 }, 50).courseSync).toBe(base.courseSync)
})

test('choices made before syncing existed go first with the oldest time', () => {
  const old: WorkspaceState = { ...emptyWorkspace(), lesson: 14, marks: { a: { known: true }, b: { tags: ['x'] } } }
  expect(sent(seedCourse(old))).toEqual([{ key: 'known:a', value: true, at: 1 }, { key: 'place', value: { lesson: 14, held: null }, at: 1 }])
  expect(sent(change(old, { lesson: 15 }, 50)))
    .toEqual([{ key: 'known:a', value: true, at: 1 }, { key: 'place', value: { lesson: 15, held: null }, at: 50 }])
})

test('a slow clock cannot make the latest choice lose', () => {
  const received = applyCourse(base, page([{ key: 'place', value: { lesson: 20, held: 14 }, at: 5000 }]), [])
  expect(received).toMatchObject({ lesson: 20, heldLesson: 14 })
  expect(sent(change(received, { lesson: 21 }, 100))).toEqual([{ key: 'place', value: { lesson: 21, held: 14 }, at: 5001 }])
})

test('the newer side wins for each choice on its own', () => {
  const local = change(base, { lesson: 14, marks: { a: { known: true } } }, 100)
  const next = applyCourse(local, page([{ key: 'place', value: { lesson: 30, held: null }, at: 200 },
    { key: 'known:a', value: false, at: 50 }]), [])
  expect(next).toMatchObject({ lesson: 30, heldLesson: undefined, marks: { a: { known: true } } })
  expect(sent(next)).toEqual([{ key: 'known:a', value: true, at: 100 }])
})

test('a page read by a tab that fell behind does not bring an old choice back', () => {
  const now = applyCourse(base, page([{ key: 'place', value: { lesson: 30, held: null }, at: 200 }], 9), [])
  expect(applyCourse(now, page([{ key: 'place', value: { lesson: 20, held: null }, at: 100 }], 4), []).lesson).toBe(30)
})

test('sent choices are done, even when the server corrected their time', () => {
  const local = change(base, { lesson: 14 }, 9_000_000)
  const after = applyCourse(local, page([{ key: 'place', value: { lesson: 14, held: null }, at: 400 }]), sent(local))
  expect(sent(after)).toEqual([])
  expect(sent(change(after, { lesson: 15 }, 500))[0].at).toBe(500)
})

test('a choice changed again while sending still waits', () => {
  const first = change(base, { lesson: 14 }, 100)
  const second = change(first, { lesson: 15 }, 110)
  const after = applyCourse(second, page([{ key: 'place', value: { lesson: 14, held: null }, at: 100 }]), sent(first))
  expect(after.lesson).toBe(15)
  expect(sent(after)).toEqual([{ key: 'place', value: { lesson: 15, held: null }, at: 110 }])
})

test('unmarking from another device keeps tags and deck', () => {
  const state = { ...base, marks: { a: { known: true, tags: ['x'], deck: 'y' } } }
  expect(applyCourse(state, page([{ key: 'known:a', value: false, at: 5 }]), []).marks.a).toEqual({ known: false, tags: ['x'], deck: 'y' })
})

test('sends at most 200 choices at once and remembers the position', () => {
  const many = recordCourse(base, markLesson(base, lesson(1, 'N5', Array.from({ length: 201 }, (_, i) => 'i' + i)), true), 5)
  expect(sent(many)).toHaveLength(200)
  const after = applyCourse(many, page([], 200), sent(many))
  expect(sent(after)).toHaveLength(1)
  expect(courseBatch(after).cursor).toBe(200)
})

test('refuses a malformed page', () => {
  const good = { cursor: 1, more: false, changes: [{ key: 'place', value: { lesson: 1, held: null }, at: 1 }, { key: 'known:a', value: true, at: 1 }] }
  expect(readCoursePage(good)).toEqual(good)
  for (const bad of [null, { ...good, changes: undefined }, { ...good, cursor: '1' }, { ...good, more: 1 },
    ...[{ key: 'known:a', value: true, at: '1' }, { key: 'known:a', value: 'yes', at: 1 }, { key: 'tags:a', value: true, at: 1 },
      { key: 'place', value: true, at: 1 }, { key: 'place', value: { lesson: '1', held: null }, at: 1 },
      { key: 'place', value: { lesson: 1 }, at: 1 }, null].map((row) => ({ ...good, changes: [row] }))]) {
    expect(() => readCoursePage(bad)).toThrow()
  }
})
