import { expect, test } from 'vitest'
import cases from '../../../packages/content/fixtures/course-cases.json'
import { currentLesson, heldLesson, jumpTo, percent, readProgress } from './course'
import { entry, memoryOf } from './course-sample'
import type { Review } from './course-sample'
import type { Lesson } from './course'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import { split, threeDays } from './days'
import type { Split } from './days'
import { align, kanaFirst, segments, visible } from './furigana'
import type { RubyMode } from './furigana'
import { isRight } from './mini-test'
import { reviewBoard } from './review'
import { emptyWorkspace } from './workspace'

// The iPhone runs the same file in CourseTests.swift. Times have no zone and mean the local clock.
const course = cases.lessons as Lesson[]
const entries = course.flatMap(({ items, level }) => items.map((id) => entry(id, level, id[1] === 'g' ? 'grammar' : 'vocabulary')))
type Row = [id: string, at: string, rating: number, undone?: boolean]

async function study({ reviews, known }: { reviews: unknown[][]; known: string[] }, now?: Date) {
  const units = await memoryOf((reviews as Row[]).map(([id, at, rating, undone]): Review => [id, new Date(at), rating as 1 | 3, undone]), now)
  return { units, progress: readProgress(entries, units, Object.fromEntries(known.map((id) => [id, { known: true }]))) }
}

test.each(cases.cases)('$name', async (item) => {
  const now = new Date(item.now)
  const { units, progress } = await study(item, now)
  const lesson = currentLesson(course, progress, item.chosen ?? undefined)
  const days = threeDays({ course, entries, units, progress, lesson, newCap: 8, now })
  expect({
    learned: [...progress.learned].sort(), current: lesson?.n ?? null,
    held: heldLesson(course, progress, item.held ?? undefined, lesson?.n)?.n ?? null,
    percent: Object.fromEntries(levels.map((level) =>
      [level, percent(course.filter((row) => row.level === level).flatMap(({ items }) => items), progress.learned)])),
    yesterday: { ...days.yesterday, lesson: days.yesterday.lesson?.n ?? null, lastStudied: days.yesterday.lastStudied ?? null },
    today: days.today,
    tomorrow: { ...days.tomorrow, lesson: days.tomorrow.lesson?.n ?? null },
  }).toEqual(item.expect)
})

test.each(cases.jumps)('jump: $name', async (item) => {
  const { progress } = await study(item)
  const from = { ...emptyWorkspace(), lesson: item.from.lesson ?? undefined, heldLesson: item.from.held ?? undefined }
  const { lesson, heldLesson: held } = jumpTo(from, course, progress, item.to)
  expect({ lesson: lesson ?? null, held: held ?? null }).toEqual(item.expect)
})

test.each(cases.splits)('new items $left with a cap of $cap', ({ cap, done, left, expect: total }) => {
  expect(split(cap, done as Split, left as Split)).toEqual(total)
})

const taught = new Map(Object.entries(cases.kanjiLevels)) as Map<string, Level>
const markup = (parts: { text: string; reading?: string }[]) => parts.map(({ text, reading }) => reading ? `${text}[${reading}]` : text).join('')
test.each(cases.align as string[][])('%s read %s', (text, reading, result) => { expect(align(text, reading)).toBe(result) })
test.each(cases.readings as string[][])('%s at %s, %s', (text, level, mode, result) => {
  expect(markup(visible(segments(text), level as Level, mode as RubyMode, taught))).toBe(result)
})
test.each(cases.kanaFirst as [string, Level, RubyMode, boolean][])('%s at %s, %s: kana first is %s', (text, level, mode, result) => {
  expect(kanaFirst(text, level, mode, taught)).toBe(result)
})
test.each(cases.typed as [string, string, boolean][])('%s typed as %s: %s', (reading, input, result) => {
  expect(isRight({ k: 'type', entry: { readings: [reading] } as never, answer: reading, ask: '', why: '', review: [] }, input)).toBe(result)
})

test.each(cases.boards)('review board: $name', async ({ reviews, now: time, expect: board }) => {
  const now = new Date(time)
  const pool = [...entries, entry('ak0', 'N5', 'kanji')]
  const units = await memoryOf((reviews as Row[]).map(([id, at, rating, undone]): Review => [id, new Date(at), rating as 1 | 3, undone]), now)
  expect(reviewBoard(pool, units, now)).toEqual(board)
})
