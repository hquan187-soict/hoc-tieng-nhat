import { expect, test } from 'vitest'
import { swipeRating } from './swipe'

test('rate only beyond threshold on the dominant axis', () => {
  expect([swipeRating(-80, 20), swipeRating(-30, 80), swipeRating(80, 0), swipeRating(0, -80)]).toEqual([1, 2, 3, 4])
  expect(swipeRating(63, 60)).toBeUndefined()
})
