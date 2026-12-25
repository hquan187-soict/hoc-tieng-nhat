import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { currentLesson } from './course'
import type { Lesson, Progress } from './course'
import { localDay } from './workspace'

export type Count = { done: number; total: number }
export type Days = {
  yesterday: { lesson?: Lesson; fresh: string[]; reviewed: number; forgotten: number; lastStudied?: string }
  today: { review: Count; again: number; words: Count; grammar: Count }
  tomorrow: { due: number; fresh: number; lesson?: Lesson }
}

export function threeDays({ course, entries, units, progress, lesson, newCap, now }: {
  course: Lesson[]; entries: ContentEntry[]; units: MemoryProjection['units']
  progress: Progress; lesson?: Lesson; newCap: number; now: Date
}): Days {
  const date = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  const today = localDay(now)
  const before = localDay(date(-1))
  const entryOf = new Map(entries.flatMap((entry) => entry.senses.map(({ unitId }) => [unitId, entry.id] as const)))

  const yesterdayIds = new Set<string>()
  let reviewed = 0
  let forgotten = 0
  let lastStudied: string | undefined
  const review = { done: 0, total: 0 }
  let again = 0
  let due = 0
  for (const unit of units) {
    if (!unit.card) continue
    const rows = unit.history.filter(({ applied }) => applied)
      .map(({ atMs, outcome }) => ({ day: localDay(new Date(atMs!)), outcome }))
    const old = rows.filter(({ day }) => day === before)
    if (old.length) {
      reviewed++
      if (old.some(({ outcome }) => outcome === 'incorrect')) forgotten++
      const id = entryOf.get(unit.memoryUnitId)
      if (id) yesterdayIds.add(id)
    }
    for (const { day } of rows) if (day < today && (!lastStudied || day > lastStudied)) lastStudied = day

    const waiting = unit.card.dueMs <= now.getTime()
    if (!waiting && unit.card.dueMs < date(2).getTime()) due++
    if (rows[0].day === today) again += Number(waiting)
    else if (waiting) review.total++
    else if (rows.some(({ day }) => day === today)) { review.done++; review.total++ }
  }

  const firstOn = (day: string) => entries.filter(({ id }) => {
    const at = progress.firstAt.get(id)
    return at !== undefined && localDay(new Date(at)) === day
  })
  const studied = course.map((item) => ({ item, count: item.items.filter((id) => yesterdayIds.has(id)).length }))
    .reduce<{ item?: Lesson; count: number }>((best, row) => row.count > best.count ? row : best, { count: 0 })

  const grammarIds = new Set(entries.filter(({ kind }) => kind === 'grammar').map(({ id }) => id))
  const learnedToday = firstOn(today)
  const doneGrammar = learnedToday.filter(({ id }) => grammarIds.has(id)).length
  const doneWords = learnedToday.length - doneGrammar
  const left = lesson?.items.filter((id) => !progress.learned.has(id)) ?? []
  const leftGrammar = left.filter((id) => grammarIds.has(id)).length
  const leftWords = left.length - leftGrammar
  const reserved = Number(newCap >= 2 && doneGrammar + leftGrammar > 0)
  const words = Math.max(doneWords, Math.min(newCap - reserved, doneWords + leftWords))
  const grammar = Math.max(doneGrammar, Math.min(newCap - words, doneGrammar + leftGrammar))

  // Tomorrow assumes that today's new items get done.
  let rest = left.length - (words - doneWords) - (grammar - doneGrammar)
  let next = lesson
  if (lesson && rest <= 0) {
    next = currentLesson(course, { ...progress, learned: new Set([...progress.learned, ...lesson.items]) }, lesson.n)
    rest = next?.items.filter((id) => !progress.learned.has(id)).length ?? 0
  }
  return {
    yesterday: { lesson: studied.item, fresh: firstOn(before).slice(0, 5).map(({ text }) => text), reviewed, forgotten, lastStudied },
    today: { review, again, words: { done: doneWords, total: words }, grammar: { done: doneGrammar, total: grammar } },
    tomorrow: { due, fresh: Math.min(newCap, rest), lesson: next },
  }
}

export function batch(today: Days['today'], newCap: number, only?: 'tu' | 'ngu-phap') {
  const left = { words: only === 'ngu-phap' ? 0 : today.words.total - today.words.done,
    grammar: only === 'tu' ? 0 : today.grammar.total - today.grammar.done }
  return left.words + left.grammar > 0 ? left
    : { words: only === 'ngu-phap' ? 0 : newCap || 8, grammar: Number(only !== 'tu') }
}
