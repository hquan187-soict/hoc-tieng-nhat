import type { ReviewEvent } from '@htn/contracts'
import { DEFAULT_SCHEDULER_ID } from '@htn/contracts'
import { Rating, replayMemory } from '@htn/fsrs'
import { answerKey } from '@htn/content'

export type FieldPart = { type: 'text' | 'image'; value: string } | { type: 'bold' | 'end-bold' | 'break' }
export type PackageNote = { guid: string; reversed: boolean; front: FieldPart[]; back: FieldPart[] }
export type DeckImage = { id: string; name: string; blob: Blob; mayExport: boolean }
export type PackageContent = { notes: PackageNote[]; media: DeckImage[] }
export type Deck = { id: string; name: string; notes: PackageNote[]; media: DeckImage[]; reviews: ReviewEvent[] }
export const maxDeckNotes = 1_000

export function newDeck(name: string): Deck {
  return { id: crypto.randomUUID(), name, notes: [], media: [], reviews: [] }
}

export function addPackage(deck: Deck, content: PackageContent) {
  const notes = new Map(deck.notes.map((note) => [note.guid, note]))
  const media = new Map(deck.media.map((image) => [image.id, image]))
  const conflicts: string[] = []
  const referenced = new Set<string>()
  let added = 0
  for (const note of content.notes) {
    const old = notes.get(note.guid)
    if (old && JSON.stringify(old) !== JSON.stringify(note)) { conflicts.push(note.guid); continue }
    if (!old) {
      notes.set(note.guid, note)
      added++
    }
    for (const part of [...note.front, ...note.back]) if (part.type === 'image') referenced.add(part.value)
  }
  if (notes.size > maxDeckNotes) throw new Error('Mỗi bộ có tối đa 1.000 ghi mục.')
  for (const image of content.media) if (referenced.has(image.id) && !media.has(image.id)) media.set(image.id, image)
  if (media.size > 124 || [...media.values()].reduce((total, item) => total + item.blob.size, 0) > 12 * 1024 * 1024) {
    throw new Error('Bộ thẻ vượt giới hạn 124 ảnh hoặc 12 MiB ảnh.')
  }
  return { deck: { ...deck, notes: [...notes.values()], media: [...media.values()] }, conflicts, added }
}

export function plainField(value: string): FieldPart[] {
  return value.split(/\r?\n/).flatMap((line, index) =>
    index ? [{ type: 'break' }, { type: 'text', value: line }] : [{ type: 'text', value: line }])
}

export function recallText(parts: FieldPart[]) {
  return parts.map((part) => part.type === 'text' ? part.value : part.type === 'break' ? ' ' : '').join('').trim()
}

export function deckCards(deck: Deck) {
  return deck.notes.flatMap((note) => {
    const key = deck.id + '/' + note.guid
    const direct = { id: key + '/0', front: note.front, back: note.back }
    return note.reversed ? [direct, { id: key + '/1', front: note.back, back: note.front }] : [direct]
  })
}

export function deckReview(cardId: string, correct: boolean, assisted: boolean, at: number, durationMs: number, id: string): ReviewEvent {
  return {
    schemaVersion: 1, type: 'review.completed', eventId: id, memoryUnitId: cardId, deviceSequence: 1,
    occurredAt: new Date(at).toISOString(), schedulerConfigId: DEFAULT_SCHEDULER_ID, contentVersion: 1, mode: 'recall',
    outcome: assisted ? 'correct_assisted' : correct ? 'correct_independent' : 'incorrect',
    rating: assisted ? null : correct ? Rating.Good : Rating.Again, hintLevel: assisted ? 1 : 0,
    responseTimeMs: Math.min(2_147_483_647, Math.max(0, durationMs)),
  }
}

export function correctRecall(answer: string, expected: string) {
  const value = answerKey(answer)
  return Boolean(value && value === answerKey(expected))
}

export function deckMemory(deck: Deck) {
  return replayMemory([], deck.reviews)
}
