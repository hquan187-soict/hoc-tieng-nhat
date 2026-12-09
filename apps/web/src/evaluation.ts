import { calendarRange } from './calendar-model'
import type { Exercise } from '@htn/content'
import type { ReviewEvent } from '@htn/contracts'

export type ActiveSpan = { start: number; end: number }
export type StudySkill = 'recall' | 'reading' | 'listening' | 'grammar'
export type SessionIdentity = { id: string; title: string; kind: 'practice' | 'mock' | 'deck'
  mock?: { version: number; setId: string; revision: string } }
type Attempt = { id: string; at: number; outcome: ReviewEvent['outcome']; assisted: boolean; skill: StudySkill; recall: boolean; confused: boolean
  mockAnswer?: { revision: string; selected: number | null } }
export type EvaluationSession = SessionIdentity & { spans: ActiveSpan[]; attempts: Attempt[] }
export type EvaluationSessions = Record<string, EvaluationSession>

export const reportSkills: Record<StudySkill, string> = {
  recall: 'Từ vựng / gọi nhớ', reading: 'Đọc', listening: 'Nghe', grammar: 'Ngữ pháp',
}

export function questionSkill(kind: Exercise['kind']): StudySkill {
  if (kind === 'listening' || kind === 'dictation') return 'listening'
  if (kind === 'jp-vn' || kind === 'vn-jp' || kind === 'pair') return 'recall'
  if (kind === 'kana' || kind === 'context') return 'reading'
  return 'grammar'
}

export function combineSpans(spans: ActiveSpan[]) {
  const combined: ActiveSpan[] = []
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (!(span.end > span.start)) continue
    const prior = combined.at(-1)
    if (prior && span.start <= prior.end) prior.end = Math.max(prior.end, span.end)
    else combined.push({ ...span })
  }
  return combined
}

function updateSession(sessions: EvaluationSessions | undefined, identity: SessionIdentity,
  next: (session: EvaluationSession) => EvaluationSession): EvaluationSessions {
  return { ...sessions, [identity.id]: next(sessions?.[identity.id] ?? { ...identity, spans: [], attempts: [] }) }
}

export function logActive(sessions: EvaluationSessions | undefined, identity: SessionIdentity, span: ActiveSpan) {
  return updateSession(sessions, identity, (session) => ({ ...session, spans: combineSpans([...session.spans, span]) }))
}

export function logAttempt(sessions: EvaluationSessions | undefined, identity: SessionIdentity,
  event: Pick<ReviewEvent, 'eventId' | 'occurredAt' | 'outcome' | 'hintLevel' | 'mode' | 'confusedWithUnitId'>, skill: StudySkill,
  mockAnswer?: Attempt['mockAnswer']) {
  return updateSession(sessions, identity, (session) => session.attempts.some(({ id }) => id === event.eventId) ? session : {
    ...session, attempts: [...session.attempts, {
      id: event.eventId, at: Date.parse(event.occurredAt), outcome: event.outcome, skill,
      assisted: event.outcome === 'correct_assisted' || (event.hintLevel ?? 0) > 0,
      recall: event.mode === 'recall', confused: Boolean(event.confusedWithUnitId),
      ...(mockAnswer && { mockAnswer }),
    }],
  })
}

export function reportWeek(sessions: EvaluationSessions, now: Date, previous = false, invalidated: readonly string[] = []) {
  const anchor = new Date(now)
  if (previous) anchor.setDate(anchor.getDate() - 7)
  const { start, end } = calendarRange(anchor, 'week')
  const low = start.getTime()
  const high = end.getTime()
  const rows = Object.values(sessions).flatMap((entry) => {
    const spans = entry.spans.map((span) => ({ start: Math.max(span.start, low), end: Math.min(span.end, high) }))
      .filter((span) => span.end > span.start)
    const attempts = entry.attempts.filter(({ at }) => at >= low && at < high)
    const first = Math.min(...spans.map((span) => span.start), ...attempts.map(({ at }) => at))
    if (first === Infinity) return []
    return [{ ...entry, first, spans, attempts, activeMs: spans.reduce((sum, span) => sum + span.end - span.start, 0) }]
  }).sort((a, b) => b.first - a.first)
  const activeMs = combineSpans(rows.flatMap(({ spans }) => spans)).reduce((sum, span) => sum + span.end - span.start, 0)
  const practice = rows.filter(({ kind }) => kind !== 'mock').flatMap(({ attempts }) => attempts)
  const recall = practice.filter((item) => item.recall && item.outcome !== 'ungradable' && item.outcome !== 'skipped')
  const retired = new Set(invalidated)
  const mock = rows.filter(({ kind }) => kind === 'mock').flatMap(({ attempts }) => attempts)
    .filter(({ mockAnswer }) => !mockAnswer || !retired.has(mockAnswer.revision))
  const correct = (attempts: Attempt[]) => attempts.filter((item) => !item.assisted && item.outcome === 'correct_independent').length
  const assisted = (attempts: Attempt[]) => attempts.filter((item) => item.assisted).length
  return { start, end, rows, activeMs,
    independent: correct(recall), assisted: assisted(practice), recallTotal: recall.length,
    confusion: recall.filter((item) => item.confused).length,
    mock: Object.entries(reportSkills).map(([key, label]) => {
      const subset = mock.filter(({ skill }) => skill === key)
      return { label, correct: correct(subset), assisted: assisted(subset), total: subset.length }
    }),
  }
}
