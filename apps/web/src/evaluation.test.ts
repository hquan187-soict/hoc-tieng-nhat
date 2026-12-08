import { expect, test } from 'vitest'
import { logActive, logAttempt, reportWeek } from './evaluation'
import { deckReview } from './personal-deck'
import { researchAggregate, researchContribution } from './research'

const practice = { id: 'practice', title: 'Từ vựng giả', kind: 'practice' } as const
const mock = { id: 'mock', title: 'Đề luyện giả', kind: 'mock' } as const
const edge = new Date(2026, 11, 7).getTime()
const event = (id: string, at: number, assisted = false, correct = true) => deckReview('synthetic', correct, assisted, at, 300, id)

test('splits active time and events at local Monday, unioning overlapping sessions', () => {
  const now = new Date(2026, 11, 7, 10)
  let data = logActive(undefined, practice, { start: edge - 1_500, end: edge + 2_500 })
  data = logActive(data, mock, { start: edge + 1_000, end: edge + 3_000 })
  data = logAttempt(data, practice, event('last-week', edge - 1), 'recall')
  data = logAttempt(data, practice, event('this-week', edge, true), 'recall')
  data = logAttempt(data, practice, event('this-week', edge, true), 'recall')
  data = logAttempt(data, practice, { ...event('confusion', edge + 2, false, false), confusedWithUnitId: 'related' }, 'recall')
  data = logAttempt(data, mock, event('mock', edge + 2_000), 'listening')
  data = logAttempt(data, practice, { ...event('passive', edge + 4_000), mode: 'passive', outcome: 'ungradable' }, 'listening')
  expect(reportWeek(data, now)).toMatchObject({ activeMs: 3_000, independent: 0, assisted: 1, recallTotal: 2, confusion: 1 })
  expect(reportWeek(data, now).mock.find(({ label }) => label === 'Nghe')).toMatchObject({ correct: 1, total: 1 })
  expect(reportWeek(data, now, true)).toMatchObject({ activeMs: 1_500, independent: 1, assisted: 0, recallTotal: 1 })
})

test('research needs an opted-in completed week, emits aggregate fields only and suppresses small groups', () => {
  const now = new Date(2026, 11, 14, 10)
  const started = { version: 1, granted: true, at: edge - 1 } as const
  let data = logActive(undefined, practice, { start: edge, end: edge + 126_000 })
  data = logAttempt(data, practice, event('private-event-id', edge + 1), 'recall')
  const week = reportWeek(data, now, true)
  expect(researchContribution(undefined, week, +now)).toBeNull()
  expect(researchContribution({ ...started, at: edge + 1 }, week, +now)).toBeNull()
  expect(researchContribution(started, reportWeek(data, now), +now)).toBeNull()
  const aggregate = researchContribution(started, week, +now)
  expect(aggregate).toEqual({ activeMinutes: 2, independent: 1, assisted: 0 })
  expect(JSON.stringify(aggregate)).not.toMatch(/private-event-id|Từ vựng|synthetic/)
  const eligible = new Map(Array.from({ length: 5 }, (_, index) => [String(index), aggregate]))
  eligible.set('not-opted-in', null)
  expect(researchAggregate(eligible)).toEqual({ participants: 5, activeMinutes: 10, independent: 5, assisted: 0 })
  eligible.set('0', researchContribution({ ...started, granted: false, at: +now }, week, +now))
  expect(researchAggregate(eligible)).toBeNull()
  expect(reportWeek(data, now, true).independent).toBe(1)
})
