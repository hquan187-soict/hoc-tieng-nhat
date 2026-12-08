import { expect, test } from 'vitest'
import { confirmNote, projectNotes } from './notebook'

const note = (body: string, title = 'Từ mới') => ({ title, body, folder: null })
const initial = confirmNote(crypto.randomUUID(), null, note('mây\nsáng'))

test('merges disjoint edits in either arrival order and keeps revision history', () => {
  const a = confirmNote(initial.noteId, initial.id, note('đám mây\nsáng'))
  const b = confirmNote(initial.noteId, initial.id, note('mây\nbuổi sáng', 'Nhật ký'))
  for (const edits of [[a, b], [b, a]]) {
    const result = projectNotes([initial, ...edits, edits[1]]).notes
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ title: 'Nhật ký', body: 'đám mây\nbuổi sáng' })
    expect(result[0].history).toHaveLength(2)
  }
})

test('keeps both versions on overlaps and routes later edits to the preserved copy', () => {
  const a = confirmNote(initial.noteId, initial.id, note('trời\nsáng'))
  const b = confirmNote(initial.noteId, initial.id, note('đêm\nsáng'))
  const c = confirmNote(initial.noteId, b.id, note('đêm\ntối'))
  const { notes } = projectNotes([initial, a, b, b, c, c])
  expect(notes.map(({ body, conflictOf }) => [body, conflictOf])).toEqual([
    ['trời\nsáng', undefined], ['đêm\ntối', initial.noteId],
  ])
})

test('retry and stale edit cannot revive a deleted note', () => {
  const deletion = confirmNote(initial.noteId, initial.id, note(''), true)
  const stale = confirmNote(initial.noteId, initial.id, note('sửa khi offline'))
  expect(projectNotes([initial, deletion, stale, initial, stale]).notes).toEqual([])
})
