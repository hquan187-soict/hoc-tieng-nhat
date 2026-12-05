import type { components } from './generated'

type Schemas = components['schemas']
export type ReviewEvent = Schemas['ReviewEvent']
export type PushRequest = Schemas['PushRequest']
export type PushResult = Schemas['PushResult']
export type JournalEntry = Schemas['ReviewJournalEntry']
export type JournalPosition = Schemas['JournalPosition']
export type PullPage = Schemas['PullPage']
export type JournalSnapshot = Schemas['ReviewJournalSnapshot']

export const PUSH_LIMIT = 20
export const PUSH_BYTES = 65_536

type ObjectValue = Record<string, unknown>
const eventFields = new Set([
  'schemaVersion', 'eventId', 'type', 'memoryUnitId', 'deviceSequence', 'occurredAt',
  'schedulerConfigId', 'contentVersion', 'outcome', 'rating', 'hintLevel', 'responseTimeMs',
  'mode', 'questionRevisionId', 'confusedWithUnitId',
])
const outcomes = new Set(['correct_independent', 'correct_assisted', 'incorrect', 'skipped', 'ungradable'])
const rejectionCodes = new Set(['INVALID_EVENT', 'CONFLICT', 'UNSUPPORTED_VERSION'])
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const dateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export function reviewTimeMs(value: string): number {
  if (!dateTimePattern.test(value)) return Number.NaN
  // Previously accepted leap seconds remain readable without changing the stored event.
  if (value.slice(17, 19) === '60') {
    return Date.parse(value.slice(0, 17) + '59' + value.slice(19)) + 1_000
  }
  return Date.parse(value)
}

export function isObject(value: unknown): value is ObjectValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value)
}

export const DEFAULT_SCHEDULER_ID = '00000000-0000-4000-8000-000000000006'

export function isRetention(value: unknown): value is number {
  return typeof value === 'number' && value >= 0.7 && value <= 0.97 && Math.round(value * 100) / 100 === value
}

// FSRS-6 clamp table for the fixed one-step relearning profile.
const fsrsWeightRanges = [
  [.001, 100], [.001, 100], [.001, 100], [.001, 100], [1, 10], [.001, 4], [.001, 4], [.001, .75],
  [0, 4.5], [0, .8], [.001, 3.5], [.001, 5], [.001, .25], [.001, .9], [0, 4], [0, 1], [1, 6],
  [0, 2], [0, 2], [.01, .8], [.1, .8],
]

export function isFSRSWeights(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === fsrsWeightRanges.length
    && fsrsWeightRanges.every(([low, high], index) =>
      typeof value[index] === 'number' && value[index] >= low && value[index] <= high)
}

export function isQuestionRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function position(value: unknown): value is JournalPosition {
  return value === null || nonEmpty(value)
}

function integer(value: unknown, min: number, max: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

export function isReviewEvent(value: unknown): value is ReviewEvent {
  return isObject(value)
    && Object.keys(value).every((key) => eventFields.has(key))
    && value.schemaVersion === 1
    && isUuid(value.eventId)
    && value.type === 'review.completed'
    && nonEmpty(value.memoryUnitId)
    && integer(value.deviceSequence, 1, Number.MAX_SAFE_INTEGER)
    && typeof value.occurredAt === 'string'
    && Number.isFinite(reviewTimeMs(value.occurredAt))
    && isUuid(value.schedulerConfigId)
    && integer(value.contentVersion, 1, 2_147_483_647)
    && typeof value.outcome === 'string' && outcomes.has(value.outcome)
    && (value.rating === undefined || value.rating === null || integer(value.rating, 1, 4))
    && (value.hintLevel === undefined || integer(value.hintLevel, 0, 2_147_483_647))
    && (value.responseTimeMs === undefined || integer(value.responseTimeMs, 0, 2_147_483_647))
    && (value.mode === undefined || value.mode === 'recall' || value.mode === 'recognition' || value.mode === 'passive')
    && (value.questionRevisionId === undefined || isQuestionRevision(value.questionRevisionId))
    && (value.confusedWithUnitId === undefined || (nonEmpty(value.confusedWithUnitId)
      && [...value.confusedWithUnitId].length <= 128 && value.confusedWithUnitId !== value.memoryUnitId))
}

// Individual event errors produce a per-event rejection, so only IDs are checked here.
export function isPushEnvelope(value: unknown): value is {
  deviceId: string
  batchId: string
  events: (ObjectValue & { eventId: string })[]
} {
  if (!isObject(value) || Object.keys(value).length !== 3
      || !isUuid(value.deviceId) || !isUuid(value.batchId)
      || !Array.isArray(value.events) || value.events.length < 1 || value.events.length > PUSH_LIMIT
      || !value.events.every((event) => isObject(event) && isUuid(event.eventId))) return false
  return new Set(value.events.map((event) => event.eventId.toLowerCase())).size === value.events.length
}

export function acknowledgedIds(batch: Pick<ReviewEvent, 'eventId'>[], value: unknown): string[] {
  if (!isObject(value) || !Array.isArray(value.accepted) || !Array.isArray(value.duplicates)
      || !Array.isArray(value.rejected)) throw new Error('Invalid Push ACK')
  const confirmed: unknown[] = [...value.accepted, ...value.duplicates]
  const rejected: unknown[] = value.rejected.map((item) => {
    if (!isObject(item) || typeof item.code !== 'string' || !rejectionCodes.has(item.code)) {
      throw new Error('Invalid Push ACK')
    }
    return item.eventId
  })
  const received = [...confirmed, ...rejected]
  const expected = new Set(batch.map((event) => event.eventId.toLowerCase()))
  if (expected.size !== batch.length || received.length !== expected.size
      || !received.every((id) => isUuid(id) && expected.delete(id.toLowerCase()))) {
    throw new Error('Invalid Push ACK')
  }
  return (confirmed as string[]).map((id) => id.toLowerCase())
}

function isJournalEntry(value: unknown): value is JournalEntry {
  if (!isObject(value) || !isUuid(value.changeId) || !nonEmpty(value.cursor)
      || !position(value.previousCursor) || !isObject(value.change)) return false
  const change = value.change
  if (change.type === 'review.completed') {
    return isUuid(change.deviceId) && isReviewEvent(change.event)
      && (change.clockSkew === undefined || change.clockSkew === 'future')
      && (change.effectiveAtMs === undefined || (change.clockSkew === 'future'
        && integer(change.effectiveAtMs, 0, 8_640_000_000_000_000)))
  }
  if (change.type === 'scheduler.configured') return isUuid(change.configId) && isRetention(change.retention)
    && (change.weights === undefined || isFSRSWeights(change.weights))
  return change.type === 'review.invalidated' && isUuid(change.targetEventId) && nonEmpty(change.reason)
}

function isChain(changes: unknown, start: JournalPosition, end: JournalPosition): changes is JournalEntry[] {
  if (!Array.isArray(changes)) return false
  const ids = new Set<string>()
  const cursors = new Set<JournalPosition>([start])
  let previous = start
  for (const entry of changes) {
    if (!isJournalEntry(entry) || entry.previousCursor !== previous
        || ids.has(entry.changeId.toLowerCase()) || cursors.has(entry.cursor)) return false
    ids.add(entry.changeId.toLowerCase())
    cursors.add(entry.cursor)
    previous = entry.cursor
  }
  return previous === end
}

export function readPullPage(input: unknown): PullPage {
  if (!isObject(input) || input.schemaVersion !== 1 || !position(input.fromCursor)
      || !position(input.nextCursor) || typeof input.hasMore !== 'boolean'
      || !isChain(input.changes, input.fromCursor, input.nextCursor)
      || (input.hasMore && input.changes.length === 0)) throw new Error('Invalid Pull page')
  return {
    schemaVersion: 1, fromCursor: input.fromCursor, changes: input.changes,
    nextCursor: input.nextCursor, hasMore: input.hasMore,
  }
}

export function readSnapshot(input: unknown): JournalSnapshot {
  if (!isObject(input) || input.schemaVersion !== 1 || !position(input.cursor)
      || !isChain(input.changes, null, input.cursor)) throw new Error('Invalid snapshot')
  return { schemaVersion: 1, cursor: input.cursor, changes: input.changes }
}

export function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameJson(item, right[index]))
  }
  if (!isObject(left) || !isObject(right)) return false
  return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every((key) => Object.hasOwn(right, key) && sameJson(left[key], right[key]))
}

export function appendPage(journal: JournalEntry[], cursor: JournalPosition, value: unknown) {
  const page = readPullPage(value)
  if (page.fromCursor !== cursor) throw new Error('Stale Pull page')
  const changes = [...journal, ...page.changes]
  if (!isChain(changes, null, page.nextCursor)) throw new Error('Invalid combined journal')
  return { cursor: page.nextCursor, changes }
}

export function replaceJournal(journal: JournalEntry[], value: unknown) {
  const snapshot = readSnapshot(value)
  if (snapshot.changes.length < journal.length || journal.some((entry, index) => {
    const next = snapshot.changes[index]
    return entry.changeId !== next.changeId || !sameJson(entry.change, next.change)
  })) throw new Error('Snapshot changes committed history')
  return snapshot
}
