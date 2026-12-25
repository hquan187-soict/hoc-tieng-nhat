import { expect, test } from 'vitest'
import { currentLesson, heldLesson, jumpTo, markLesson, percent, pinLesson, readCourse, readProgress } from './course'
import { entry, lesson, memoryOf } from './course-sample'
import { applyCourse, courseBatch, emptyCourseSync, recordCourse } from './course-sync'
import type { Review } from './course-sample'
import { emptyWorkspace } from './workspace'

const course = [lesson(1, 'N5', ['a', 'b', 'c']), lesson(2, 'N5', ['d', 'e', 'f']),
  lesson(26, 'N4', ['g', 'h', 'i']), lesson(51, 'N3', ['j', 'k', 'l'])]
const entries = course.flatMap(({ items, level }) => items.map((id) => entry(id, level)))
const day = (n: number) => new Date(2026, 11, n, 10)
const progress = async (reviews: Review[], known: string[] = []) => readProgress(entries, await memoryOf(reviews),
  Object.fromEntries(known.map((id) => [id, { known: true }])))
const done = (...lessons: number[]) => course.filter(({ n }) => lessons.includes(n)).flatMap(({ items }) => items)

test('counts a scheduled review or a known mark, not an undone or recognition one', async () => {
  const { learned, firstAt } = await progress(
    [['a', day(1)], ['a', day(2)], ['b', day(1), 3, true], ['c', day(1), 3, false, 'recognition']], ['d'])
  expect([...learned].sort()).toEqual(['a', 'd'])
  expect([...firstAt]).toEqual([['a', day(1).getTime()]])
})

test('rounds down and shows 100 only when complete', () => {
  expect(percent(['a', 'b', 'c'], new Set(['a', 'b']))).toBe(66)
  const many = Array.from({ length: 1000 }, (_, i) => String(i))
  expect(percent(many, new Set(many.slice(1)))).toBe(99)
  expect(percent(many, new Set(many))).toBe(100)
  expect(percent([], new Set())).toBe(0)
})

test('starts at lesson 1, follows the newest first-learned item, ignores old-card reviews', async () => {
  expect(currentLesson(course, await progress([]))?.n).toBe(1)
  expect(currentLesson(course, await progress([['a', day(1)], ['g', day(2)]]))?.n).toBe(26)
  expect(currentLesson(course, await progress([['a', day(1)], ['g', day(2)], ['a', day(3)]]))?.n).toBe(26)
})

test('keeps the chosen lesson even when another device studies elsewhere', async () => {
  expect(currentLesson(course, await progress([['j', day(4)]]), 2)?.n).toBe(2)
})

test('moves on when done, crosses lines, wraps to the first gap, ends when all done', async () => {
  expect(currentLesson(course, await progress([], done(2)), 2)?.n).toBe(26)
  expect(currentLesson(course, await progress([], done(51)), 51)?.n).toBe(1)
  expect(currentLesson(course, await progress([], done(1, 2, 26, 51)), 51)).toBeUndefined()
})

test('one bookmark survives repeated jumps and clears on return or completion', async () => {
  const some = await progress([['d', day(1)]])
  const first = jumpTo(emptyWorkspace(), course, some, 26)
  expect(first).toMatchObject({ lesson: 26, heldLesson: 2, level: 'N4' })
  const second = jumpTo(first, course, some, 51)
  expect(second).toMatchObject({ lesson: 51, heldLesson: 2, level: 'N3' })
  expect(heldLesson(course, some, second.heldLesson)?.n).toBe(2)
  expect(jumpTo(second, course, some, 2)).toMatchObject({ lesson: 2, heldLesson: undefined, level: 'N5' })
  expect(heldLesson(course, await progress([], done(2)), 2)).toBeUndefined()
  // A finished bookmark gives way to the next unfinished place.
  expect(jumpTo(second, course, await progress([], done(2)), 1).heldLesson).toBe(51)
  // Choosing the lesson already open changes nothing.
  expect(jumpTo(first, course, some, 26)).toMatchObject({ lesson: 26, heldLesson: 2 })
})

test('a fresh account jumping from an untouched lesson 1 holds nothing', async () => {
  const none = await progress([])
  const chosen = jumpTo(emptyWorkspace(), course, none, 2)
  expect(chosen).toMatchObject({ lesson: 2, heldLesson: undefined })
  expect(jumpTo(chosen, course, none, 26).heldLesson).toBe(2)
})

test('ignores a chosen or held number missing from the course', async () => {
  const none = await progress([])
  expect(currentLesson(course, none, 77)?.n).toBe(1)
  expect(heldLesson(course, none, 77)).toBeUndefined()
  const state = { ...emptyWorkspace(), lesson: 77, heldLesson: 78 }
  expect(jumpTo(state, course, none, 26)).toMatchObject({ lesson: 26, heldLesson: undefined })
  expect(jumpTo(state, course, none, 99)).toBe(state)
})

test('marks and unmarks a lesson without losing tags or deck', () => {
  const state = { ...emptyWorkspace(), marks: { a: { tags: ['x'], deck: 'y' }, z: { known: true } } }
  const marked = markLesson(state, course[0], true)
  expect(marked.marks).toEqual({ a: { tags: ['x'], deck: 'y', known: true }, b: { known: true }, c: { known: true }, z: { known: true } })
  expect(markLesson(marked, course[0], false).marks.a).toEqual({ tags: ['x'], deck: 'y', known: false })
})

test('rejects a malformed course and drops ids missing from the pack', () => {
  const read = (lessons: unknown) => readCourse({ schemaVersion: 1, lessons }, entries)
  expect(read(course)).toEqual(course)
  expect(read([{ ...course[0], items: ['a', 'gone'] }])?.[0].items).toEqual(['a'])
  for (const bad of [undefined, [], [course[0], course[0]], [{ ...course[0], level: 'N1' }], [{ ...course[0], items: [1] }],
    [{ ...course[0], n: 0 }], [{ ...course[0], title: 3 }], [null]]) expect(read(bad)).toBeUndefined()
  expect(readCourse(undefined, entries)).toBeUndefined()
  expect(readCourse({}, entries)).toBeUndefined()
})

test('the place held is never the lesson already open', async () => {
  // Left 2 for 1, then finished 1: the learner is back on 2 and needs no bookmark to it.
  const after = await progress([], done(1))
  const current = currentLesson(course, after, 1)
  expect(current?.n).toBe(2)
  expect(heldLesson(course, after, 2, current?.n)).toBeUndefined()
  expect(heldLesson(course, after, 26, current?.n)?.n).toBe(26)
})

test('a finished lesson cannot become the current one', async () => {
  const state = { ...emptyWorkspace(), lesson: 2 }
  expect(jumpTo(state, course, await progress([], done(1)), 1)).toBe(state)
})

test('pinning keeps the guessed lesson but never replaces a chosen one', () => {
  const state = emptyWorkspace()
  expect(pinLesson(state, course, course[1]).lesson).toBe(2)
  expect(pinLesson({ ...state, lesson: 77 }, course, course[1]).lesson).toBe(2)
  expect(pinLesson({ ...state, lesson: 26 }, course, course[1]).lesson).toBe(26)
  expect(pinLesson(state, undefined, undefined)).toBe(state)
})

test('a guessed lesson is sent with the oldest time, so a real choice elsewhere wins', () => {
  const state = { ...emptyWorkspace(), courseSync: emptyCourseSync }
  const pinned = recordCourse(state, pinLesson(state, course, course[1]), 5000)
  expect(courseBatch(pinned).changes).toEqual([{ key: 'place', value: { lesson: 2, held: null }, at: 1 }])
  const elsewhere = { cursor: 1, more: false, changes: [{ key: 'place', value: { lesson: 26, held: null }, at: 40 }] }
  expect(applyCourse(pinned, elsewhere, courseBatch(pinned).changes).lesson).toBe(26)
})
