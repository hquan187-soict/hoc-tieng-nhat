import { expect, test } from 'vitest'
import { addPackage, correctRecall, deckCards, deckMemory, deckReview, newDeck, plainField } from './personal-deck'

const content = {
  notes: [{ guid: 'fixture', reversed: true, front: plainField('雲'), back: plainField('Mây') }],
  media: [],
}

test('import retry and GUID conflict leave deck content and schedule unchanged', () => {
  const id = crypto.randomUUID()
  const original = addPackage(newDeck('Từ giả'), content).deck
  const withReview = { ...original, reviews: [deckReview(deckCards(original)[0].id, true, false, 1, 0, id)] }
  expect(addPackage(withReview, content)).toEqual({ deck: withReview, conflicts: [], added: 0 })
  const changed = { ...content, notes: [{ ...content.notes[0], back: plainField('Nắng') }] }
  expect(addPackage(withReview, changed)).toEqual({ deck: withReview, conflicts: ['fixture'], added: 0 })
  expect(() => addPackage(withReview, {
    ...content, notes: Array.from({ length: 1_000 }, (_, index) => ({ ...content.notes[0], guid: String(index) })),
  })).toThrow('tối đa')
  expect(withReview.notes).toHaveLength(1)
})

test('FSRS changes only on rated independent recall', async () => {
  expect(correctRecall('まつ', 'まづ')).toBe(false)
  expect(correctRecall('Ma', 'Má')).toBe(false)
  const deck = addPackage(newDeck('Từ giả'), content).deck
  const [forward, reverse] = deckCards(deck)
  const now = Date.parse('2026-12-07T00:00:00Z')
  deck.reviews.push(deckReview(forward.id, false, true, now, 200, crypto.randomUUID()))
  const before = await deckMemory(deck)
  expect(before.units[0].card).toBeNull()
  expect(before.units[0].history[0].applied).toBe(false)
  deck.reviews.push(deckReview(reverse.id, true, false, now + 1, 200, crypto.randomUUID()))
  const after = await deckMemory(deck)
  expect(after.units.find((item) => item.memoryUnitId === reverse.id)?.card?.reps).toBe(1)
  expect(after.units.find((item) => item.memoryUnitId === forward.id)?.card).toBeNull()
})
