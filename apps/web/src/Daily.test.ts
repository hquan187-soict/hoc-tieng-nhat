import { expect, test } from 'vitest'
import { dailyStats } from './Daily'

test('local streak survives an empty today, ends at a gap and ignores invalidated reviews', () => {
  const date = (day: number) => new Date(2026, 11, day, 10)
  const history = [1, 3, 4, 4, 5].map(day => ({
    atMs: +date(day), mode: 'recall', invalidated: day === 5 ? 'undo' : null,
  }))
  const units = [{ history, card: { dueMs: +date(5) } }] as Parameters<typeof dailyStats>[0]
  expect(dailyStats(units, date(4))).toMatchObject({ streak: 2, done: 2, due: 0 })
  expect(dailyStats(units, date(5))).toMatchObject({ streak: 2, done: 0, due: 1 })
  expect(dailyStats(units, date(6)).streak).toBe(0)
})
