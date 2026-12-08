import { expect, test } from 'vitest'
import { calendarRange, forecast, studyCalendarFile } from './calendar-model'

test('includes overdue cards and excludes the start of the next forecast day', () => {
  const now = new Date(2026, 11, 8, 12)
  const due = [new Date(2026, 11, 7), new Date(2026, 11, 14, 23), new Date(2026, 11, 15)]
  expect(forecast(due.map((date) => date.getTime()), now).map(({ count }) => count)).toEqual([2, 3, 3, 3])
  expect(calendarRange(now, 'week').start).toEqual(new Date(2026, 11, 7))
  expect(calendarRange(now, 'month').end).toEqual(new Date(2027, 0, 1))
})

test('exports stable ICS identity, UTC times and escaped UTF-8 text', () => {
  const now = new Date('2026-12-08T12:00:00.000Z')
  const title = 'Ôn N5; cấu trúc, cách đọc \\ mẫu\n' + '日本語'.repeat(12)
  const contents = studyCalendarFile([{ id: 'fixture-id', title, startsAt: now.getTime() }], now)
  expect(contents.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75)).toBe(true)
  expect(contents).toContain('UID:fixture-id@hoctiengnhat.local\r\n')
  expect(contents).toContain('DTSTART:20261208T120000Z\r\n')
  expect(contents.replaceAll('\r\n ', '')).toContain('SUMMARY:Ôn N5\\; cấu trúc\\, cách đọc \\\\ mẫu\\n' + '日本語'.repeat(12))
})
