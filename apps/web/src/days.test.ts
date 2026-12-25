import { expect, test } from 'vitest'
import { currentLesson, readProgress } from './course'
import { entry, lesson, memoryOf } from './course-sample'
import type { Review } from './course-sample'
import { batch, threeDays } from './days'

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => prefix + i)
const course = [lesson(1, 'N5', [...ids('a', 20), 'ag0', 'ag1']), lesson(26, 'N4', [...ids('b', 20), ...ids('bg', 9)])]
const entries = course.flatMap(({ items, level }) => items.map((id) => entry(id, level, id[1] === 'g' ? 'grammar' : 'vocabulary')))
const none = { words: 0, kanji: 0, grammar: 0 }
const now = new Date(2026, 11, 25, 10)
const at = (day: number, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute)

async function days(reviews: Review[], { chosen, newCap = 8, known = [] as string[], when = now }: {
  chosen?: number; newCap?: number; known?: string[]; when?: Date } = {}) {
  const units = await memoryOf(reviews)
  const progress = readProgress(entries, units, Object.fromEntries(known.map((id) => [id, { known: true }])))
  return threeDays({ course, entries, units, progress, lesson: currentLesson(course, progress, chosen), newCap, now: when })
}

test('yesterday lists the main lesson, five new words, reviewed and forgotten cards', async () => {
  const { yesterday } = await days([['b0', at(20)], ...ids('a', 7).map((id): Review => [id, at(24)]),
    ['b0', at(24), 1], ['b0', at(24, 10)]])
  expect(yesterday.lesson?.n).toBe(1)
  expect(yesterday.fresh).toEqual(ids('例a', 5))
  expect(yesterday).toMatchObject({ reviewed: 8, forgotten: 1 })
})

test('a review at 23:59 is yesterday and at 00:01 is today', async () => {
  const { yesterday, today } = await days([['a0', at(24, 23, 59)], ['a1', at(25, 0, 1)]])
  expect(yesterday.reviewed).toBe(1)
  expect(yesterday.fresh).toEqual(['例a0'])
  expect(today.words.done).toBe(1)
})

test('a rest day names the last study day; a new account names none', async () => {
  expect((await days([['a0', at(20)], ['a1', at(22)]])).yesterday).toMatchObject({ reviewed: 0, lastStudied: '2026-12-22' })
  expect((await days([])).yesterday).toEqual({ lesson: undefined, fresh: [], reviewed: 0, forgotten: 0, lastStudied: undefined })
})

test('new cards due again in ten minutes do not reopen the review ticket', async () => {
  const old = ids('b', 18)
  const reviews: Review[] = [...old.map((id): Review => [id, at(1)]), ...old.map((id): Review => [id, at(25, 8)]),
    ...ids('a', 8).map((id): Review => [id, at(25, 9)])]
  // The old cards return one day later at the earliest, so only the new ones are due again.
  expect((await days(reviews, { chosen: 1 })).today).toMatchObject({ review: { done: 18, total: 18 }, again: 8 })
})

test('old cards still due keep the review ticket open', async () => {
  const { today } = await days([['b0', at(1)], ['b1', at(1)], ['b0', at(25, 8)]])
  expect(today.review.total).toBe(2)
})

test('splits the daily cap between words and grammar', async () => {
  expect((await days([])).today).toMatchObject({ words: { done: 0, total: 7 }, grammar: { done: 0, total: 1 } })
  expect((await days([], { chosen: 26, known: ids('b', 20) })).today)
    .toMatchObject({ words: { total: 0 }, grammar: { total: 8 } })
  expect((await days([], { newCap: 0 })).today).toMatchObject({ words: { total: 0 }, grammar: { total: 0 } })
  expect((await days([], { newCap: 1 })).today).toMatchObject({ words: { total: 1 }, grammar: { total: 0 } })
  expect((await days([], { known: ids('a', 18) })).today).toMatchObject({ words: { total: 2 }, grammar: { total: 2 } })
})

test('today counts new items from the previous lesson after a jump', async () => {
  const { today } = await days(ids('a', 3).map((id): Review => [id, at(25)]), { chosen: 26 })
  expect(today.words).toEqual({ done: 3, total: 7 })
})

test('finishing the cap still offers another batch', async () => {
  const { today } = await days([...ids('a', 7), 'ag0'].map((id): Review => [id, at(25)]))
  expect(today).toMatchObject({ words: { done: 7, total: 7 }, grammar: { done: 1, total: 1 } })
  const left = { words: 13, kanji: 9, grammar: 1 }
  expect(batch(today, 8, left)).toEqual({ words: 5, kanji: 2, grammar: 1 })
  expect(batch(today, 0, left)).toEqual({ words: 5, kanji: 2, grammar: 1 })
  expect(batch(today, 8, left, 'grammar')).toEqual({ ...none, grammar: 2 })
  expect(batch(today, 8, left, 'kanji')).toEqual({ ...none, kanji: 4 })
  expect(batch(today, 8, left, 'words')).toEqual({ ...none, words: 8 })
  // A part that has run out leaves its places to the others.
  expect(batch(today, 8, { words: 13, kanji: 0, grammar: 0 })).toEqual({ ...none, words: 8 })
  expect(batch(today, 8, { words: 1, kanji: 9, grammar: 3 })).toEqual({ words: 1, kanji: 6, grammar: 1 })
})

test('a batch finishes what is left of today first', async () => {
  const { today } = await days(ids('a', 3).map((id): Review => [id, at(25)]))
  expect(batch(today, 8, none)).toEqual({ words: 4, kanji: 0, grammar: 1 })
  expect(batch(today, 8, none, 'words')).toEqual({ ...none, words: 4 })
})

test('tomorrow counts cards due after now and before the end of tomorrow', async () => {
  const units = (await memoryOf(ids('a', 5).map((id): Review => [id, at(20)]))).map((unit, i) => ({ ...unit,
    card: { ...unit.card!, dueMs: +[at(24), at(25, 20), at(26, 1), at(26, 23, 59), at(27, 0, 0)][i] } }))
  const progress = readProgress(entries, units, {})
  const { tomorrow } = threeDays({ course, entries, units, progress, lesson: course[0], newCap: 8, now })
  expect(tomorrow).toMatchObject({ due: 3, fresh: 8 })
  expect(tomorrow.lesson?.n).toBe(1)
})

test('tomorrow moves to the next lesson when today finishes this one', async () => {
  const { tomorrow } = await days([], { known: [...ids('a', 18), 'ag0'] })
  expect(tomorrow.lesson?.n).toBe(26)
  expect(tomorrow.fresh).toBe(8)
})

test('asking for one finished kind still offers more of it', () => {
  const today = { review: { done: 0, total: 0 }, again: 0, words: { done: 7, total: 7 }, kanji: { done: 0, total: 0 }, grammar: { done: 0, total: 1 } }
  expect(batch(today, 8, none, 'words')).toEqual({ ...none, words: 8 })
  expect(batch(today, 8, none)).toEqual({ ...none, grammar: 1 })
})
