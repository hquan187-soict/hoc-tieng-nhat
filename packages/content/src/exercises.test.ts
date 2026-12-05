import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { exerciseKinds, exerciseMode, exercises, grade, isNearAnswer, kanaFromRomaji, reviewRating, validateImport } from './index'

const fixture = () => JSON.parse(readFileSync(new URL('../fixtures/p06-exercises.json', import.meta.url), 'utf8'))

test('validates the fixed bank and both reviewed templates', () => {
  const { entries, issues } = validateImport(fixture())
  expect(issues).toEqual([])
  const bank = exercises({ schemaVersion: 1, version: 3, entries })
  expect(new Set(bank.map(({ kind }) => kind))).toEqual(new Set(exerciseKinds))
  expect(bank.every(({ revisionId, unitId, explanation }) => revisionId.startsWith('p06-3-') && unitId && explanation)).toBe(true)
  const invalid = fixture()
  invalid[2].questions[0].answers[0] = '休みます'
  expect(validateImport(invalid).issues).toMatchObject([{ row: 3, code: 'INVALID_ENTRY' }])
  const draft = fixture()
  draft[0].questions[0].approval = 'draft'
  expect(validateImport(draft).issues.length).toBeGreaterThan(0)
  const reorder = fixture()
  reorder[0].questions.find((question: { kind: string }) => question.kind === 'reorder').answers = ['架空猫']
  expect(validateImport(reorder).issues.length).toBeGreaterThan(0)
})

test('grades only reviewed alternatives and keeps assisted and recognition outside the recall schedule', () => {
  const bank = exercises({ schemaVersion: 1, version: 3, entries: validateImport(fixture()).entries })
  const [recall] = bank
  const recognition = bank.find(({ kind }) => kind === 'listening')!
  expect(kanaFromRomaji('kakuuneko')).toBe('かくうねこ')
  expect(kanaFromRomaji("kan'i gakkou shinbun")).toBe('かんい がっこう しんぶん')
  expect(grade(recall, ' かくうねこ ', 0)).toBe('correct_independent')
  expect(grade(recall, '架空猫', 1)).toBe('correct_assisted')
  expect(grade(recall, 'かくねこ', 0)).toBe('incorrect')
  expect(isNearAnswer(recall, 'かくねこ')).toBe(true)
  expect(isNearAnswer(recall, 'あめ')).toBe(false)
  expect(reviewRating(recall, 'correct_independent')).toBe(3)
  expect(reviewRating(recall, 'correct_assisted')).toBeNull()
  expect(reviewRating(recall, 'incorrect')).toBe(1)
  expect(exerciseMode(recognition)).toBe('recognition')
  expect(reviewRating(recognition, 'correct_independent')).toBeNull()
})
