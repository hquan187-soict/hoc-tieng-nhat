import { answerKey } from '@htn/content'

export function validMockChoices(options: string[], correct: number) {
  return Array.isArray(options) && options.length >= 2 && options.length <= 4 &&
    options.every(option => typeof option === 'string' && answerKey(option)) &&
    new Set(options.map(answerKey)).size === options.length && Number.isInteger(correct) && correct >= 0 && correct < options.length
}
