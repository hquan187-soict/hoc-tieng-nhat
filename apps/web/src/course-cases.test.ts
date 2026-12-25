import { expect, test } from 'vitest'
import cases from '../../../packages/content/fixtures/course-cases.json'
import { currentLesson, heldLesson, jumpTo, percent, readProgress } from './course'
import { entry, memoryOf } from './course-sample'
import type { Review } from './course-sample'
import type { Lesson } from './course'
import { levels } from './curriculum-model'
import { threeDays } from './days'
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
