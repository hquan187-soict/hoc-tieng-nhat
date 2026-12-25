import type { ContentEntry } from '@htn/content'
import { DEFAULT_SCHEDULER_ID } from '@htn/contracts'
import type { JournalEntry, ReviewEvent } from '@htn/contracts'
import { replayMemory } from '@htn/fsrs'
import type { Lesson } from './course'
import type { Level } from './curriculum-model'

// Test data. Entry ids differ from unit ids on purpose.
export const lesson = (n: number, level: Level, items: string[]): Lesson =>
  ({ n, level, title: 'Bài mẫu ' + n, ja: '文' + n, items })

export const entry = (id: string, level: Level = 'N5', kind: ContentEntry['kind'] = 'vocabulary') => ({
  id, level, kind, text: '例' + id, readings: ['れい'], romaji: [], formation: '', relatedIds: [], visibility: 'public',
  source: { license: 'FIXTURE', url: 'https://fixtures.example.invalid', attribution: 'Mẫu' },
  senses: [{ id: id + '-sense', unitId: id + '-unit', meaningKey: id, meaning: 'nghĩa ' + id }], questions: [],
}) as unknown as ContentEntry

export type Review = [id: string, at: Date, rating?: 1 | 3, undone?: boolean, mode?: 'recall' | 'recognition']

export async function memoryOf(reviews: Review[], now?: Date) {
  const events = reviews.map(([id, at, rating = 3, , mode = 'recall'], i) => ({
    schemaVersion: 1, type: 'review.completed', eventId: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'),
    memoryUnitId: id + '-unit', mode, contentVersion: 1, occurredAt: at.toISOString(), deviceSequence: i + 1,
    outcome: rating === 1 ? 'incorrect' : 'correct_independent', rating: mode === 'recall' ? rating : null,
    schedulerConfigId: DEFAULT_SCHEDULER_ID,
  }) as unknown as ReviewEvent)
  const undone = reviews.flatMap(([, , , undo], i) => undo
    ? [{ change: { type: 'review.invalidated', targetEventId: events[i].eventId, reason: 'undo' } } as unknown as JournalEntry] : [])
  return (await replayMemory(undone, events, now?.getTime())).units
}
