import type { ContentEntry, ContentSense } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { readProgress } from './course'
import type { Lesson } from './course'
import type { Level } from './curriculum-model'
import type { WorkspaceState } from './workspace'

export type Pick =
  /** `fill` tops the session up with new cards when the content has no lessons to take them from. */
  | { kind: 'due'; limit: number; fill?: Level }
  | { kind: 'lesson'; lesson: Lesson; words: number; grammar: number }
  | { kind: 'check'; lesson: Lesson }

export function pickCards(entries: ContentEntry[], units: MemoryProjection['units'], marks: WorkspaceState['marks'],
  pick: Pick, now: Date, random = Math.random): { entry: ContentEntry; sense: ContentSense }[] {
  const { learned } = readProgress(entries, units, marks)
  const cards = (list: ContentEntry[]) => list.flatMap((entry) => entry.senses.map((sense) => ({ entry, sense })))
  if (pick.kind === 'due') {
    const dueAt = new Map(units.flatMap(({ memoryUnitId, card }) => card && card.dueMs <= now.getTime() ? [[memoryUnitId, card.dueMs]] : []))
    const due = cards(entries).filter(({ sense }) => dueAt.has(sense.unitId))
      .sort((a, b) => dueAt.get(a.sense.unitId)! - dueAt.get(b.sense.unitId)!)
    const fresh = pick.fill ? cards(entries.filter(({ id, level }) => level === pick.fill && !learned.has(id))) : []
    return [...due, ...fresh].slice(0, pick.limit)
  }
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const items = pick.lesson.items.flatMap((id) => byId.get(id) ?? [])
  if (pick.kind === 'check') {
    return items.map((entry) => ({ entry, order: random() })).sort((a, b) => a.order - b.order).slice(0, 10)
      .map(({ entry }) => ({ entry, sense: entry.senses[0] }))
  }
  const fresh = items.filter(({ id }) => !learned.has(id))
  return cards([...fresh.filter(({ kind }) => kind !== 'grammar').slice(0, pick.words),
    ...fresh.filter(({ kind }) => kind === 'grammar').slice(0, pick.grammar)])
}
