import { exerciseMode, exercises } from '@htn/content'
import type { ContentPack, Exercise } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { localDay } from './workspace'
import type { StudyDraft, WorkspaceState } from './workspace'

export const planModes = {
  balanced: { label: 'Cân bằng', reviewCap: 20, newCap: 8, newEvery: 3 },
  accelerated: { label: 'Tăng tốc', reviewCap: 30, newCap: 16, newEvery: 2 },
  light: { label: 'Nhẹ', reviewCap: 10, newCap: 4, newEvery: 3 },
  bedtime: { label: 'Trước khi ngủ', reviewCap: 3, newCap: 0, newEvery: 0 },
  vacation: { label: 'Kỳ nghỉ', reviewCap: 5, newCap: 0, newEvery: 0 },
  catchup: { label: 'Bù bài', reviewCap: 30, newCap: 0, newEvery: 0 },
  exam: { label: 'Ôn trước kỳ thi', reviewCap: 25, newCap: 5, newEvery: 4 },
  custom: { label: 'Tùy chỉnh', reviewCap: 20, newCap: 8, newEvery: 3 },
} as const

export const skills = { all: 'Mọi kỹ năng', recall: 'Gọi nhớ', reading: 'Đọc kana', listening: 'Nghe', grammar: 'Ngữ pháp' } as const
export type Skill = keyof typeof skills
export type PlanMode = keyof typeof planModes
export type PlanSettings = { mode: PlanMode; reviewCap: number; newCap: number }
const { reviewCap, newCap } = planModes.balanced
export const defaultPlan: PlanSettings = { mode: 'balanced', reviewCap, newCap }
export const estimatedMinutesPerQuestion = 1

type Lane = 'review' | 'new'
type Counts = Record<Lane, number>
export type PlanUsage = { days: Record<string, Counts>; turns: Counts; offered: Record<string, number> }
const emptyCounts: Counts = { review: 0, new: 0 }

export function planDraft(drafts: WorkspaceState['drafts']): StudyDraft | undefined {
  return Object.values(drafts).find((draft) => draft.planned && draft.results.length < draft.questionIds.length)
}

function matches(question: Exercise, skill: Skill, entryKind: string) {
  switch (skill) {
    case 'all': return true
    case 'recall': return question.kind === 'jp-vn' || question.kind === 'vn-jp'
    case 'reading': return question.kind === 'kana'
    case 'listening': return question.kind === 'listening' || question.kind === 'dictation'
    case 'grammar': return entryKind === 'grammar'
  }
}

export function buildPlan(pack: ContentPack, memory: MemoryProjection, state: WorkspaceState,
  { now, minutes, skill, lesson }: { now: Date; minutes?: number; skill: Skill; lesson?: ReadonlySet<string> }) {
  const day = localDay(now)
  const settings = state.plan ?? defaultPlan
  const used = state.planUsage?.days[day] ?? emptyCounts
  const counts = { ...used }
  const turns = { ...(state.planUsage?.turns ?? emptyCounts) }
  const offered = { ...state.planUsage?.offered }
  const age = (id: string) => Object.hasOwn(offered, id) ? offered[id] : 0
  const elapsed = state.activeMs[day] ?? 0
  const remaining = Math.max(0, Math.floor((state.minutes * 60_000 - elapsed) / 60_000))
  const budget = Math.floor(Math.min(remaining, minutes ?? remaining) / estimatedMinutesPerQuestion)
  const memoryById = new Map(memory.units.map((unit) => [unit.memoryUnitId, unit]))
  const entries = new Map(pack.entries.flatMap((entry) => entry.senses.map(({ unitId }) => [unitId, entry] as const)))
  const lanes = { review: [], new: [] } as Record<Lane, {
    question: Exercise; entryId: string; priority: number; weakness: number; due: number
  }[]>
  const seen = { review: new Set<string>(), new: new Set<string>() }
  for (const question of exercises(pack)) {
    const entry = entries.get(question.unitId)
    if (!entry || !matches(question, skill, entry.kind)) continue
    const unit = memoryById.get(question.unitId)
    const due = unit?.card?.dueMs
    if (due !== undefined && (due > now.getTime() || exerciseMode(question) !== 'recall')) continue
    const lane = due === undefined ? 'new' : 'review'
    if ((lane === 'new' && (state.marks[entry.id]?.known || lesson?.has(entry.id) === false)) || seen[lane].has(question.unitId)) continue
    seen[lane].add(question.unitId)
    lanes[lane].push({
      question, entryId: entry.id, due: due ?? 0,
      priority: Number(entry.level === (state.level ?? 'N5')),
      weakness: (unit?.evidence.incorrect ?? 0) + (unit?.evidence.assisted ?? 0),
    })
  }

  const questions: Exercise[] = []
  const selectedEntries = new Set<string>()
  const { newEvery } = planModes[settings.mode]
  for (let slot = 0; slot < budget; slot++) {
    const takeNew = newEvery > 0 && (turns.review + turns.new + 1) % newEvery === 0
    const order: Lane[] = takeNew ? ['new', 'review'] : ['review', 'new']
    let picked = false
    for (const lane of order) {
      if (counts[lane] >= (lane === 'review' ? settings.reviewCap : settings.newCap)) continue
      const oldestFirst = (turns[lane] + 1) % 3 === 0
      const candidate = lanes[lane].filter(({ entryId }) => !selectedEntries.has(entryId)).sort((a, b) =>
        (oldestFirst ? age(a.question.unitId) - age(b.question.unitId) : 0) ||
        b.priority - a.priority || b.weakness - a.weakness || a.due - b.due ||
        age(a.question.unitId) - age(b.question.unitId))[0]
      if (!candidate) continue
      selectedEntries.add(candidate.entryId)
      questions.push(candidate.question)
      counts[lane]++
      turns[lane]++
      offered[candidate.question.unitId] = turns.review + turns.new
      picked = true
      break
    }
    if (!picked) break
  }

  const due = new Set(lanes.review.map(({ entryId }) => entryId)).size
  return {
    questions, due, reviews: counts.review - used.review, fresh: counts.new - used.new,
    usage: { days: { ...state.planUsage?.days, [day]: counts }, turns, offered },
  }
}
