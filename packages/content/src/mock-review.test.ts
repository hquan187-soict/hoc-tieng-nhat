import { expect, test } from 'vitest'
import { checkMockReview, mockLevels, mockReviewDigest, mockSkills } from './mock-review'

const source = {
  url: 'https://fixtures.example.invalid/p14', version: 'fixture-r1', license: 'FIXTURE',
  attribution: 'Dữ liệu kiểm mẫu', web: true, offline: true, evidence: 'Fixture only',
}
const review = (material: unknown) => ({
  reviewer: 'Fixture reviewer', evidence: 'Fixture only', sha256: mockReviewDigest(material),
})

function fixture() {
  const counts = Object.fromEntries(mockLevels.map(level => [level, Object.fromEntries(mockSkills.map(skill => [skill, 1]))]))
  const blueprint = { revision: 'r1', counts, review: review(['r1', counts]) }
  const sets = mockLevels.flatMap(level => [1, 2, 3].map(number => {
    const id = level + '-MOCK-0' + number
    const questions = mockSkills.map(skill => ({
      id: id + '-' + skill, skill, prompt: 'Câu giả ' + id + ' ' + skill,
      options: ['A', 'B', 'C'], correct: 0, explanation: 'Giải thích fixture', source,
      ...(skill === 'reading' ? { passage: 'Đoạn giả ' + id, passageSource: source } : {}),
      ...(skill === 'listening' ? {
        audio: { kind: 'natural', takeId: id, sha256: mockReviewDigest(id),
          transcript: 'Transcript giả ' + id, source, transcriptSource: source },
      } : {}),
    }))
    return { id, level, revision: 'r1', questions, review: review([id, level, 'r1', blueprint.review.sha256, questions]) }
  }))
  return { format: 'htn-p14-mock-review-v1', blueprint, sets }
}

test('recognizes the evidence structure of nine complete synthetic forms', () => {
  expect(checkMockReview(fixture())).toEqual({ sets: 9, reviewedSets: 9, naturalRecordings: 9, issues: [] })
})

test('reports missing sets, reordered sections, and stale reviews', () => {
  const input = fixture()
  input.sets.pop()
  input.sets[0].questions.reverse()
  input.blueprint.revision = 'r2'
  expect(checkMockReview(input).issues).toEqual(expect.arrayContaining([
    'EXPECTED_NINE_FIXED_SETS', 'BLUEPRINT_REVIEW_PENDING', 'N5-MOCK-01: SECTION_ORDER_OR_COUNT',
    'N5-MOCK-01: REVISION_REVIEW_PENDING',
  ]))
})

test('reports reused questions and tracks, TTS, and missing offline rights', () => {
  const input = fixture()
  const first = input.sets[0].questions
  const next = input.sets[1].questions
  next[0].prompt = first[0].prompt.toUpperCase() + '。'
  next[3].audio = first[3].audio
  input.sets[2].questions[3].audio!.kind = 'tts'
  input.sets[3].questions[0].source = { ...source, offline: false }
  expect(checkMockReview(input).issues).toEqual(expect.arrayContaining([
    'N5-MOCK-02/N5-MOCK-02-recall: DUPLICATE_QUESTION',
    'N5-MOCK-02/N5-MOCK-02-listening: AUDIO_REUSED',
    'N5-MOCK-02/N5-MOCK-02-listening: TRANSCRIPT_REUSED',
    'N5-MOCK-03/N5-MOCK-03-listening: NATURAL_AUDIO_OR_RIGHTS_MISSING',
    'N4-MOCK-01: QUESTION_RIGHTS_OR_RUBRIC_MISSING',
  ]))
})
