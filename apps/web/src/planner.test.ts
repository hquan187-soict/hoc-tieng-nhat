import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import type { ContentPack } from '@htn/content'
import { replayMemory } from '@htn/fsrs'
import { buildPlan } from './planner'
import { emptyWorkspace, localDay } from './workspace'

const entries: ContentPack['entries'] = JSON.parse(readFileSync(new URL(
  '../../../packages/content/fixtures/p06-exercises.json', import.meta.url), 'utf8'))
const pack: ContentPack = { schemaVersion: 1, version: 1, entries }
const now = new Date('2026-12-08T12:00:00Z')

test('fits the active study budget and daily caps, with one exercise per shared context', async () => {
  const memory = await replayMemory([])
  const state = emptyWorkspace()
  expect(buildPlan(pack, memory, state, { now, minutes: 5, skill: 'all' }).questions.map(({ id }) => id))
    .toEqual(['cat-from-vietnamese', 'rest-negative'])
  expect(buildPlan(pack, memory, state, { now, minutes: 1, skill: 'listening' }).questions.map(({ id }) => id))
    .toEqual(['cat-listen'])
  const first = buildPlan(pack, memory, { ...state, plan: { mode: 'custom', newCap: 1, reviewCap: 2 } },
    { now, skill: 'all' })
  expect(first.fresh).toBe(1)
  expect(buildPlan(pack, memory, { ...state, plan: { mode: 'custom', newCap: 1, reviewCap: 2 }, planUsage: first.usage },
    { now, skill: 'all' }).questions).toEqual([])
  expect(buildPlan(pack, memory, { ...state, activeMs: { [localDay(now)]: 19.5 * 60_000 } },
    { now, skill: 'all' }).questions).toEqual([])
})

test('rotates lower-priority due and new units over multiple one-question days without advancing FSRS', async () => {
  const memory = await replayMemory([])
  const high = pack.entries[0]
  const low = { ...pack.entries[2], level: 'N3' as const }
  const options = { ...pack, entries: [high, low] }
  const unit = (entry: typeof high, dueMs: number) => ({
    memoryUnitId: entry.senses[0].unitId, card: { dueMs, stability: 1, difficulty: 1, state: 2 as const, learningStep: 0, reps: 1, lapses: 0 },
    lastAtMs: dueMs - 86_400_000, history: [], preview: [],
    evidence: { assisted: 0, incorrect: 0, opportunities: 0, recognition: 0, confusions: [], rehabilitation: null },
  })
  const projection = { ...memory, units: [unit(high, now.getTime() - 100), unit(low, now.getTime() - 1)] }
  const before = structuredClone(projection)
  for (const input of [memory, projection]) {
    let state = emptyWorkspace()
    const chosen = []
    for (let index = 0; index < 3; index++) {
      const plan = buildPlan(options, input, state, {
        now: new Date(now.getTime() + index * 86_400_000), minutes: 1, skill: 'all',
      })
      expect(plan.questions).toHaveLength(1)
      chosen.push(plan.questions[0].unitId)
      state = { ...state, planUsage: plan.usage }
    }
    expect(chosen).toEqual([high.senses[0].unitId, high.senses[0].unitId, low.senses[0].unitId])
  }
  expect(projection).toEqual(before)
})

test('balances due and new, keeps known items available for due review, and ignores future due', async () => {
  const memory = await replayMemory([])
  const first = pack.entries[0]
  const due = {
    memoryUnitId: first.senses[0].unitId,
    card: { dueMs: now.getTime(), state: 2 as const, learningStep: 0, stability: 1, difficulty: 1, reps: 1, lapses: 0 },
    lastAtMs: 0, history: [], preview: [],
    evidence: { assisted: 0, incorrect: 1, opportunities: 1, recognition: 0, confusions: [], rehabilitation: null },
  }
  const state = { ...emptyWorkspace(), marks: { [first.id]: { known: true } } }
  const both = buildPlan(pack, { ...memory, units: [due] }, state, { now, skill: 'all' })
  expect([both.reviews, both.fresh]).toEqual([1, 1])
  expect(buildPlan(pack, { ...memory, units: [{ ...due, card: { ...due.card, dueMs: now.getTime() + 1 } }] },
    state, { now, skill: 'all' }).questions.map(({ id }) => id)).toEqual(['rest-negative'])
})

test('takes new items only from the given lesson and leaves reviews alone', async () => {
  const memory = await replayMemory([])
  const state = emptyWorkspace()
  const only = buildPlan(pack, memory, state, { now, skill: 'all', lesson: new Set([pack.entries[2].id]) })
  expect(only.questions.map(({ id }) => id)).toEqual(['rest-negative'])
  expect(buildPlan(pack, memory, state, { now, skill: 'all', lesson: new Set() }).questions).toEqual([])
  const first = pack.entries[0]
  const due = { memoryUnitId: first.senses[0].unitId,
    card: { dueMs: now.getTime(), state: 2 as const, learningStep: 0, stability: 1, difficulty: 1, reps: 1, lapses: 0 },
    lastAtMs: 0, history: [], preview: [],
    evidence: { assisted: 0, incorrect: 0, opportunities: 1, recognition: 0, confusions: [], rehabilitation: null } }
  expect(buildPlan(pack, { ...memory, units: [due] }, state, { now, skill: 'all', lesson: new Set() }).reviews).toBe(1)
})
