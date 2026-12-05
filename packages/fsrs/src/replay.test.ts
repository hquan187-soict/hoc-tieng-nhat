import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { readSnapshot } from '@htn/contracts'
import { createScheduler, Rating, replayMemory, trainingSequences } from './index'

function fixture(name: string) {
  return JSON.parse(readFileSync(new URL('../fixtures/' + name, import.meta.url), 'utf8'))
}

function expected(actual: { dueMs: number; state: number; learningStep: number; stability: number; difficulty: number },
  reference: typeof actual) {
  expect(actual.dueMs).toBe(reference.dueMs)
  expect(actual.state).toBe(reference.state)
  expect(actual.learningStep).toBe(reference.learningStep)
  for (const key of ['stability', 'difficulty'] as const) {
    expect(Number.isFinite(actual[key])).toBe(true)
    expect(Math.abs(actual[key] - reference[key])).toBeLessThanOrEqual(Math.max(1e-8, Math.abs(reference[key]) * 1e-6))
  }
}

test('matches every SP-04 py-fsrs transition and UTC-midnight vector', async () => {
  const golden = fixture('golden-vectors.json')
  const calendar = fixture('calendar-contract.json')
  const fsrs = await createScheduler(golden.desiredRetention)
  let count = 0
  for (const series of [...golden.cases, {
    events: calendar.events.map((event: object, index: number) =>
      index === calendar.events.length - 1 ? { ...event, expected: calendar.expected } : event),
  }]) {
    let card = fsrs.newCard({ now: new Date(series.events[0].atMs) })
    for (const event of series.events) {
      const now = new Date(event.atMs)
      card = fsrs.review({ card, grade: Rating[event.grade as 'Good'], now }).card
      if (event.expected) {
        expected({ ...card, dueMs: card.dueAt.getTime() }, event.expected)
        count++
      }
    }
  }
  expect(count).toBe(15)
})

test('matches shared v6 graduation, maximum, rounding and minimum stability boundaries', async () => {
  for (const vector of fixture('interval-contract.json')) {
    const fsrs = await createScheduler(vector.retention, vector.weights)
    let card = fsrs.newCard({ now: new Date(vector.events[0].atMs) })
    for (const event of vector.events) {
      card = fsrs.review({ card, grade: Rating[event.grade as 'Good'], now: new Date(event.atMs) }).card
    }
    expect(card.dueAt.getTime()).toBe(vector.events.at(-1).atMs + vector.delayDays * 86_400_000)
    if (vector.stability !== undefined) expect(card.stability).toBe(vector.stability)
  }
})

test('journal replay matches an independent oracle across retention changes, clock skew, late arrivals and invalidations', async () => {
  const vector = fixture('replay.json')
  const snapshot = readSnapshot(vector.snapshot)
  const projection = await replayMemory(snapshot.changes, [], vector.previewAtMs)
  expect(projection.config.retention).toBe(0.85)
  const [recall, unrelated] = projection.units
  expect(recall.evidence).toMatchObject({ opportunities: 5, assisted: 1, incorrect: 1, recognition: 1,
    confusions: [{ memoryUnitId: 'fixture-unit-v2', count: 1 }], rehabilitation: 'compare' })
  expect(recall.history.filter((row) => row.invalidated).map((row) => row.invalidated)).toEqual(['undo','content_error'])
  expect(recall.history.find((row) => row.atMs === null)?.applied).toBe(false)
  expect(recall.preview.map(({ rating }) => rating)).toEqual([1, 2, 3, 4])
  for (const unit of [recall, unrelated]) {
    const reference = vector.expected[unit.memoryUnitId]
    expected(unit.card!, reference)
    expect(unit.history.filter((event) => event.applied).map((event) => event.eventId)).toEqual(reference.appliedIds)
  }
  const reconciled = snapshot.changes.flatMap(({ change }) => change.type === 'review.completed' ? [change.event] : [])
  expect(await replayMemory(snapshot.changes, reconciled, vector.previewAtMs)).toEqual(projection)
  expect(trainingSequences(snapshot.changes)).toEqual([[{ rating: 3, days: 0 }, { rating: 2, days: 0 },
    { rating: 4, days: 1 }, { rating: 1, days: 1 }]])
})

test('preserves the selected SP-04 audit replay on the production scheduler', async () => {
  const golden = fixture('golden-vectors.json')
  const invalidated = new Set(golden.replay.events.flatMap((event: { target?: string }) => event.target ?? []))
  const active = golden.replay.events
    .filter((event: { type: string; id: string }) => ['review', 'manual'].includes(event.type) && !invalidated.has(event.id))
    .sort((a: { atMs: number; id: string }, b: { atMs: number; id: string }) => a.atMs - b.atMs || a.id.localeCompare(b.id))
  const fsrs = await createScheduler()
  let card = fsrs.newCard({ now: new Date(active[0].atMs) })
  for (const event of active) {
    card = fsrs.review({ card, now: new Date(event.atMs), grade: Rating[event.grade as 'Good'] }).card
  }
  expect(active.map((event: { id: string }) => event.id)).toEqual(golden.replay.validIds)
  expected({ ...card, dueMs: card.dueAt.getTime() }, golden.replay.expected)
})
