import { expect, test } from 'vitest'
import { entry, lesson, memoryOf } from './course-sample'
import { pickCards } from './pick-cards'

const now = new Date(2026, 11, 25, 10)
const ago = (days: number) => new Date(2026, 11, 25 - days, 9)
const ids = (cards: ReturnType<typeof pickCards>) => cards.map(({ entry }) => entry.id)
const words = Array.from({ length: 12 }, (_, i) => entry('w' + i))
const fourteen = lesson(14, 'N5', ['g', ...words.map(({ id }) => id)])
const entries = [entry('old', 'N4'), entry('older', 'N3'), ...words, entry('g', 'N5', 'grammar'), entry('other', 'N4')]

test('due cards come from every level, oldest first, and include known items', async () => {
  const units = await memoryOf([['old', ago(20)], ['older', ago(40)], ['w3', new Date(2026, 11, 25, 9, 59, 50)]], now)
  expect(ids(pickCards(entries, units, { older: { known: true } }, { kind: 'due', limit: 15 }, now))).toEqual(['older', 'old'])
  expect(ids(pickCards(entries, units, {}, { kind: 'due', limit: 1 }, now))).toEqual(['older'])
})

test('without a course it fills with new cards of the level, skipping known ones', async () => {
  const units = await memoryOf([['old', ago(20)]], now)
  expect(ids(pickCards(entries, units, { w0: { known: true } }, { kind: 'due', limit: 4, fill: 'N5' }, now)))
    .toEqual(['old', 'w1', 'w2', 'w3'])
})

test('a lesson session keeps lesson order and skips learned and known items', async () => {
  const units = await memoryOf([['w0', ago(1)], ['w1', now], ['w2', now]], now)
  const pick = { kind: 'lesson', lesson: fourteen, words: 3, kanji: 0, grammar: 0 } as const
  expect(ids(pickCards(entries, units, { w4: { known: true } }, pick, now))).toEqual(['w3', 'w5', 'w6'])
})

test('lesson session respects separate word and grammar counts', () => {
  const cards = ids(pickCards(entries, [], {}, { kind: 'lesson', lesson: fourteen, words: 7, kanji: 0, grammar: 1 }, now))
  expect(cards).toHaveLength(8)
  expect(cards.at(-1)).toBe('g')
})

test('quick check draws ten distinct items of that lesson only', async () => {
  const units = await memoryOf([['w0', ago(1)]], now)
  const cards = ids(pickCards(entries, units, {}, { kind: 'check', lesson: fourteen }, now, () => 0))
  expect(new Set(cards).size).toBe(10)
  expect(cards.every((id) => fourteen.items.includes(id))).toBe(true)
  const seen = new Set(Array.from({ length: 60 }, () => ids(pickCards(entries, units, {}, { kind: 'check', lesson: fourteen }, now))).flat())
  expect(seen.has('w0')).toBe(true)
})

test('a session can keep to one part, or to chosen items in their given order', async () => {
  const mixed = [entry('v'), entry('k', 'N5', 'kanji'), entry('g', 'N5', 'grammar')]
  const units = await memoryOf([['v', ago(20)], ['k', ago(20)]], now)
  expect(ids(pickCards(mixed, units, {}, { kind: 'due', limit: 15, only: 'kanji' }, now))).toEqual(['k'])
  expect(ids(pickCards(mixed, units, {}, { kind: 'items', items: ['g', 'v', 'gone', 'g'] }, now))).toEqual(['g', 'v'])
  expect(ids(pickCards(mixed, [], {}, { kind: 'lesson', lesson: lesson(1, 'N5', ['g', 'k', 'v']), words: 1, kanji: 1, grammar: 0 }, now))).toEqual(['v', 'k'])
})
