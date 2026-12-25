import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { localDay } from './workspace'

export type Board = {
  due: Record<'all' | ContentEntry['kind'], number>
  /** Entries missed at least twice in two weeks, worst first. */
  weak: { id: string; missed: number }[]
  /** Cards coming due on each of the next seven days, from tomorrow. */
  week: number[]
  /** The last seven days, from today. */
  history: { day: string; cards: number; missed: number }[]
}

export function reviewBoard(entries: ContentEntry[], units: MemoryProjection['units'], now: Date): Board {
  const at = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  const entryOf = new Map(entries.flatMap((entry) => entry.senses.map(({ unitId }) => [unitId, entry] as const)))
  const due = { all: 0, vocabulary: 0, kanji: 0, grammar: 0 }
  const missed = new Map<string, { id: string; missed: number; last: number }>()
  const week = Array.from({ length: 7 }, () => 0)
  const history = Array.from({ length: 7 }, (_, i) => ({ day: localDay(at(-i)), cards: 0, missed: 0 }))
  for (const { memoryUnitId, card, history: rows } of units) {
    const entry = entryOf.get(memoryUnitId)
    if (!card || !entry) continue
    if (card.dueMs <= now.getTime()) { due.all++; due[entry.kind]++ }
    else {
      // Cards due later today join tomorrow, so the first car matches the home page.
      const day = week.findIndex((_, i) => card.dueMs < at(i + 2).getTime())
      if (day >= 0) week[day]++
    }
    const applied = rows.filter(({ applied }) => applied)
    for (const day of history) {
      const that = applied.filter(({ atMs }) => localDay(new Date(atMs!)) === day.day)
      day.cards += Number(that.length > 0)
      day.missed += Number(that.some(({ outcome }) => outcome === 'incorrect'))
    }
    for (const { atMs, outcome } of applied) {
      if (outcome !== 'incorrect' || atMs! < at(-13).getTime()) continue
      const row = missed.get(entry.id) ?? { id: entry.id, missed: 0, last: 0 }
      missed.set(entry.id, { ...row, missed: row.missed + 1, last: Math.max(row.last, atMs!) })
    }
  }
  const weak = [...missed.values()].filter((row) => row.missed > 1)
    .sort((a, b) => b.missed - a.missed || b.last - a.last || (a.id < b.id ? -1 : 1)).slice(0, 3)
    .map(({ id, missed }) => ({ id, missed }))
  return { due, weak, week, history }
}
