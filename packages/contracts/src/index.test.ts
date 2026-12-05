import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { acknowledgedIds, appendPage, isReviewEvent, replaceJournal, reviewTimeMs } from './index'
import type { ReviewEvent } from './index'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/sync-v1.json', import.meta.url), 'utf8'))

test('preserves catalog IDs and history across Push ACK, Pull and snapshot', () => {
  const events: ReviewEvent[] = fixture.events
  expect(events.every(isReviewEvent)).toBe(true)
  expect(acknowledgedIds(events, fixture.ack)).toEqual([events[0].eventId])
  const page = appendPage([], null, fixture.page)
  const snapshot = replaceJournal(page.changes, fixture.snapshot)
  expect(snapshot.changes[0].change).toMatchObject({ event: { memoryUnitId: 'unit-vocab-production' } })
  expect(snapshot.cursor).toBe(fixture.snapshot.cursor)
})

test('rejects partial ACK, future schema versions, stale pages and changed snapshots', () => {
  expect(isReviewEvent({ ...fixture.events[0], schemaVersion: 2 })).toBe(false)
  expect(() => acknowledgedIds(fixture.events, { ...fixture.ack, rejected: [] })).toThrow()
  expect(() => appendPage([], 'another-cursor', fixture.page)).toThrow()
  const snapshot = structuredClone(fixture.snapshot)
  snapshot.changes[0].change.event.memoryUnitId = 'another-unit'
  expect(() => replaceJournal(fixture.page.changes, snapshot)).toThrow()
})

test('reads committed legacy clocks and leaves the original event unchanged', () => {
  const clocks = JSON.parse(readFileSync(new URL('../fixtures/review-clock.json', import.meta.url), 'utf8'))
  for (const [occurredAt, milliseconds] of Object.entries(clocks)) {
    expect(isReviewEvent({ ...fixture.events[0], occurredAt })).toBe(true)
    expect(reviewTimeMs(occurredAt)).toBe(milliseconds)
  }
})
