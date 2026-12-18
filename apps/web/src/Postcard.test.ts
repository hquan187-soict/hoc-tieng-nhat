import { expect, test } from 'vitest'
import { currentSentence } from './Postcard'

test('sentence intervals include the start and exclude the end', () => {
  const parts = [{ text: '猫。', start: 0, end: 1.25 }, { text: '犬。', start: 1.25, end: 3 }]
  expect(currentSentence(parts, 1.249)).toBe(parts[0])
  expect(currentSentence(parts, 1.25)).toBe(parts[1])
  expect(currentSentence(parts, 3)).toBeUndefined()
  expect(currentSentence([], 0)).toBeUndefined()
})
