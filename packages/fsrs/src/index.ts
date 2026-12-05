import { DefaultScheduler, Rating } from 'ts-fsrs'
import type { JournalEntry, ReviewEvent } from '@htn/contracts'
import { DEFAULT_SCHEDULER_ID, isFSRSWeights, isRetention, reviewTimeMs } from '@htn/contracts'

export const DEFAULT_RETENTION = 0.9
export const PRIMARY_RATINGS = [Rating.Again, Rating.Good] as const
export const ALL_RATINGS = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const
export type RecallRating = typeof ALL_RATINGS[number]
export { Rating }

export async function createScheduler(retention = DEFAULT_RETENTION, weights?: number[]) {
  if (!isRetention(retention)) throw new Error('Invalid FSRS retention')
  if (weights !== undefined && !isFSRSWeights(weights)) throw new Error('Invalid FSRS-6 weights')
  return DefaultScheduler({
    version: 'FSRS-6',
    weights,
    desiredRetention: retention,
    learningSteps: ['1m', '10m'],
    relearningSteps: ['10m'],
    enableFuzz: false,
    enableShortTerm: true,
    allowModelOverride: false,
    maximumInterval: 36_500,
  })
}

type Scheduler = Awaited<ReturnType<typeof createScheduler>>
type Card = ReturnType<Scheduler['newCard']>
export type SchedulerConfig = { id: string; retention: number; weights?: number[] }
const defaultConfig: SchedulerConfig = { id: DEFAULT_SCHEDULER_ID, retention: DEFAULT_RETENTION }

type Input = { event: ReviewEvent; atMs: number | null; reason?: string; pending?: boolean }
export type MemoryEvidence = {
  opportunities: number
  assisted: number
  incorrect: number
  recognition: number
  confusions: { memoryUnitId: string; count: number; lastAtMs: number }[]
  rehabilitation: 'compare' | 'unaided_recall' | 'recall_practice' | null
}

export function isRatedRecall(event: ReviewEvent): event is ReviewEvent & { rating: RecallRating } {
  return (event.mode === undefined || event.mode === 'recall')
    && ((event.outcome === 'correct_independent' && (event.rating === 2 || event.rating === 3 || event.rating === 4))
      || (event.outcome === 'incorrect' && event.rating === 1))
}

function cardView(card: Card) {
  return {
    dueMs: card.dueAt.getTime(), state: card.state, learningStep: card.learningStep,
    stability: card.stability, difficulty: card.difficulty, reps: card.reps, lapses: card.lapses,
  }
}

function compare(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0
}

function readInputs(journal: JournalEntry[], pending: ReviewEvent[]) {
  let config = defaultConfig
  const configs = new Map([[config.id, config]])
  const exclusions = new Map<string, string>()
  const inputs = new Map<string, Input>()
  for (const { change } of journal) {
    switch (change.type) {
      case 'scheduler.configured':
        config = { id: change.configId.toLowerCase(), retention: change.retention, weights: change.weights }
        configs.set(config.id, config)
        break
      case 'review.invalidated':
        exclusions.set(change.targetEventId.toLowerCase(), change.reason)
        break
      case 'review.completed': {
        const atMs = change.clockSkew === 'future' ? change.effectiveAtMs ?? null : reviewTimeMs(change.event.occurredAt)
        inputs.set(change.event.eventId.toLowerCase(), { event: change.event, atMs })
        break
      }
    }
  }
  for (const event of pending) {
    const id = event.eventId.toLowerCase()
    if (!inputs.has(id)) inputs.set(id, { event, atMs: reviewTimeMs(event.occurredAt), pending: true })
  }
  const ordered = [...inputs].map(([id, input]) => ({ ...input, id, reason: exclusions.get(id) }))
    .sort((a, b) => (a.atMs ?? Infinity) - (b.atMs ?? Infinity) || compare(a.id, b.id))
  return { ordered, config, configs }
}

export async function replayMemory(journal: JournalEntry[], pending: ReviewEvent[] = [], previewAtMs?: number) {
  const { ordered, config, configs } = readInputs(journal, pending)
  const schedulers = new Map<string, Scheduler>()
  async function schedulerFor(settings: SchedulerConfig) {
    const cached = schedulers.get(settings.id)
    if (cached) return cached
    const scheduler = await createScheduler(settings.retention, settings.weights)
    schedulers.set(settings.id, scheduler)
    return scheduler
  }

  const groups = new Map<string, typeof ordered>()
  for (const input of ordered) {
    const unit = input.event.memoryUnitId
    const group = groups.get(unit) ?? []
    group.push(input)
    groups.set(unit, group)
  }

  const units = []
  for (const [memoryUnitId, group] of groups) {
    let card: Card | undefined
    let lastAtMs: number | null = null
    let opportunities = 0
    let assisted = 0
    let incorrect = 0
    let recognition = 0
    const confusions = new Map<string, MemoryEvidence['confusions'][number]>()
    const history = []
    for (const { id, event, atMs, reason, pending: queued } of group) {
      const mode = event.mode ?? 'recall'
      let applied = false
      const unresolved = atMs === null
      if (!reason && !unresolved) {
        if (mode === 'recognition') recognition++
        if (mode === 'recall' && ['correct_independent', 'correct_assisted', 'incorrect'].includes(event.outcome)) {
          opportunities++
          if (event.outcome === 'correct_assisted') assisted++
          if (event.outcome === 'incorrect') {
            incorrect++
            const target = event.confusedWithUnitId
            if (target) {
              const count = (confusions.get(target)?.count ?? 0) + 1
              confusions.set(target, { memoryUnitId: target, count, lastAtMs: atMs })
            }
          }
        }
        const settings = configs.get(event.schedulerConfigId.toLowerCase()) ?? (event.mode === undefined ? defaultConfig : undefined)
        if (settings && isRatedRecall(event)) {
          const scheduler = await schedulerFor(settings)
          const now = new Date(atMs)
          card = scheduler.review({ card: card ?? scheduler.newCard({ now }), grade: event.rating, now }).card
          lastAtMs = atMs
          applied = true
        }
      }
      history.push({
        eventId: id, mode, outcome: event.outcome, occurredAt: event.occurredAt,
        atMs, applied, invalidated: reason ?? null, pending: queued ?? false,
      })
    }
    const evidence: MemoryEvidence = {
      opportunities, assisted, incorrect, recognition,
      confusions: [...confusions.values()].sort((a, b) => b.count - a.count || b.lastAtMs - a.lastAtMs || compare(a.memoryUnitId, b.memoryUnitId)),
      rehabilitation: confusions.size ? 'compare' : assisted ? 'unaided_recall' : incorrect ? 'recall_practice' : null,
    }
    let preview: { rating: RecallRating; dueMs: number }[] = []
    if (previewAtMs !== undefined && Number.isFinite(previewAtMs)) {
      const scheduler = await schedulerFor(config)
      const now = new Date(Math.max(previewAtMs, lastAtMs ?? 0))
      const previous = card ?? scheduler.newCard({ now })
      preview = ALL_RATINGS.map((rating) => ({
        rating, dueMs: scheduler.review({ card: previous, grade: rating, now }).card.dueAt.getTime(),
      }))
    }
    units.push({ memoryUnitId, card: card ? cardView(card) : null, lastAtMs, history, evidence, preview })
  }
  units.sort((a, b) => compare(a.memoryUnitId, b.memoryUnitId))
  return { config, units }
}

export type MemoryProjection = Awaited<ReturnType<typeof replayMemory>>

export function trainingSequences(journal: JournalEntry[]) {
  const { ordered, configs } = readInputs(journal, [])
  const units = new Map<string, { rating: RecallRating; days: number; date: number }[]>()
  for (const { event, reason, atMs } of ordered) {
    if (reason || atMs === null || !isRatedRecall(event) ||
        (event.mode !== undefined && !configs.has(event.schedulerConfigId.toLowerCase()))) continue
    const date = Math.floor(atMs / 86_400_000)
    const group = units.get(event.memoryUnitId) ?? []
    group.push({ rating: event.rating, days: group.length ? date - group[group.length - 1].date : 0, date })
    units.set(event.memoryUnitId, group)
  }
  return [...units.values()].filter((group) => group.length >= 2)
    .map((group) => group.map(({ rating, days }) => ({ rating, days })))
}
