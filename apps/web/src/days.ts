import type { ContentEntry } from '@htn/content'
import type { MemoryProjection } from '@htn/fsrs'
import { currentLesson } from './course'
import type { Lesson, Progress } from './course'
import { localDay } from './workspace'

export type Count = { done: number; total: number }
/** New items by part of the lesson. */
export type Split = { words: number; kanji: number; grammar: number }
export type Days = {
  yesterday: { lesson?: Lesson; fresh: string[]; reviewed: number; forgotten: number; lastStudied?: string }
  today: { review: Count; again: number; words: Count; kanji: Count; grammar: Count }
  tomorrow: { due: number; fresh: number; lesson?: Lesson }
}

const part = { vocabulary: 'words', kanji: 'kanji', grammar: 'grammar' } as const

export function countParts(entries: Pick<ContentEntry, 'kind'>[]): Split {
  const counts = { words: 0, kanji: 0, grammar: 0 }
  for (const { kind } of entries) counts[part[kind]]++
  return counts
}

export function unlearned(lesson: Lesson | undefined, entries: ContentEntry[], { learned }: Progress): Split {
  const items = new Set(lesson?.items.filter((id) => !learned.has(id)))
  return countParts(entries.filter(({ id }) => items.has(id)))
}

/** Keeps a place for grammar and a quarter for kanji, then fills up with words. A part that runs out leaves its places to the others. */
export function split(cap: number, done: Split, left: Split): Split {
  const grammarKeep = Number(cap >= 2 && done.grammar + left.grammar > 0)
  const kanjiKeep = Math.min(Math.floor(cap / 4), done.kanji + left.kanji)
  const fill = (part: keyof Split, room: number) => Math.max(done[part], Math.min(room, done[part] + left[part]))
  const words = fill('words', cap - grammarKeep - kanjiKeep)
  const kanji = fill('kanji', cap - words - grammarKeep)
  return { words, kanji, grammar: fill('grammar', cap - words - kanji) }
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

  const done = countParts(firstOn(today))
  const left = unlearned(lesson, entries, progress)
  const total = split(newCap, done, left)
  const count = (part: keyof Split): Count => ({ done: done[part], total: total[part] })
  const sum = ({ words, kanji, grammar }: Split) => words + kanji + grammar

  // Tomorrow assumes that today's new items get done.
  let rest = sum(left) - (sum(total) - sum(done))
  let next = lesson
  if (lesson && rest <= 0) {
    next = currentLesson(course, { ...progress, learned: new Set([...progress.learned, ...lesson.items]) }, lesson.n)
    rest = next?.items.filter((id) => !progress.learned.has(id)).length ?? 0
  }
  return {
    yesterday: { lesson: studied.item, fresh: firstOn(before).slice(0, 5).map(({ text }) => text), reviewed, forgotten, lastStudied },
    today: { review, again, words: count('words'), kanji: count('kanji'), grammar: count('grammar') },
    tomorrow: { due, fresh: Math.min(newCap, rest), lesson: next },
  }
}

/** What the next session takes: the rest of today's items, or one more full batch when today is done. */
export function batch(today: Days['today'], newCap: number, left: Split, only?: keyof Split): Split {
  const none = { words: 0, kanji: 0, grammar: 0 }
  const rest = { words: today.words.total - today.words.done, kanji: today.kanji.total - today.kanji.done,
    grammar: today.grammar.total - today.grammar.done }
  const cap = newCap || 8
  if (only) return { ...none, [only]: rest[only] || { words: cap, kanji: 4, grammar: 2 }[only] }
  return rest.words + rest.kanji + rest.grammar > 0 ? rest : split(cap, none, left)
}

/** Today's counts belong to the lesson the learner is on. Any other lesson gets a full batch. */
export function lessonBatch({ lesson, days, entries, progress, newCap }: {
  lesson?: Lesson; days: Days; entries: ContentEntry[]; progress: Progress; newCap: number
}, target: Lesson, only?: keyof Split): Split {
  const none = { done: 0, total: 0 }
  return batch(target.n === lesson?.n ? days.today : { ...days.today, words: none, kanji: none, grammar: none },
    newCap, unlearned(target, entries, progress), only)
}
