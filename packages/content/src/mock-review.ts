import { createHash } from 'node:crypto'

export const mockLevels = ['N5', 'N4', 'N3'] as const
export const mockSkills = ['recall', 'grammar', 'reading', 'listening'] as const

const expectedIds = mockLevels.flatMap(level => [1, 2, 3].map(number => level + '-MOCK-0' + number))
const sha256 = /^[a-f0-9]{64}$/
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const url = (value: unknown) => text(value) && /^https:\/\/[^/\s]+(?:\/[^\s]*)?$/u.test(value)
const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu, '')
const revision = (value: unknown) => text(value) && /^r[1-9][0-9]*$/.test(value)

export function mockReviewDigest(material: unknown) {
  return createHash('sha256').update(JSON.stringify(material)).digest('hex')
}

function recordedApproval(record: unknown, material: unknown) {
  return object(record) && text(record.reviewer) && text(record.evidence) &&
    record.sha256 === mockReviewDigest(material)
}

function recordedRights(record: unknown) {
  return object(record) && url(record.url) && text(record.version) && text(record.license) && text(record.attribution) &&
    text(record.evidence) && record.web === true && record.offline === true
}

function repeatedInAnotherSet(seen: Map<string, string>, key: string, setId: string) {
  const prior = seen.get(key)
  seen.set(key, setId)
  return prior !== undefined && prior !== setId
}

export function checkMockReview(input: unknown) {
  const issues: string[] = []
  if (!object(input) || input.format !== 'htn-p14-mock-review-v1' || !object(input.blueprint) || !Array.isArray(input.sets)) {
    return { sets: 0, reviewedSets: 0, naturalRecordings: 0, issues: ['INVALID_INVENTORY'] }
  }
  const { blueprint, sets } = input
  const { counts, review: blueprintReview } = blueprint
  const blueprintFields = [blueprint.revision, counts]
  if (!revision(blueprint.revision) || !object(counts) ||
      !mockLevels.every(level => {
        const count = counts[level]
        return object(count) && mockSkills.every(skill => typeof count[skill] === 'number' &&
          Number.isSafeInteger(count[skill]) && count[skill] > 0)
      })) {
    return { sets: sets.length, reviewedSets: 0, naturalRecordings: 0, issues: ['INVALID_BLUEPRINT'] }
  }
  if (!recordedApproval(blueprintReview, blueprintFields)) issues.push('BLUEPRINT_REVIEW_PENDING')
  const ids = sets.map(set => object(set) ? set.id : null)
  if (ids.length !== expectedIds.length || expectedIds.some(id => ids.filter(value => value === id).length !== 1)) {
    issues.push('EXPECTED_NINE_FIXED_SETS')
  }

  const seenQuestionIds = new Set<string>()
  const seenQuestions = new Set<string>()
  const seenPassages = new Map<string, string>()
  const seenTracks = new Map<string, string>()
  const seenTranscripts = new Map<string, string>()
  const naturalTracks = new Set<string>()
  let reviewedSets = 0
  for (const set of sets) {
    if (!object(set) || !text(set.id) || !expectedIds.includes(set.id) || !text(set.level) ||
        set.id.slice(0, 2) !== set.level || !revision(set.revision) || !Array.isArray(set.questions)) {
      issues.push('INVALID_SET')
      continue
    }
    const { id, level, questions } = set
    const start = issues.length
    const target = counts[level] as Record<string, number>
    const expectedReview = [id, level, set.revision, mockReviewDigest(blueprintFields), questions]
    let offset = 0
    const sectionsMatch = mockSkills.every(skill => {
      const end = offset + target[skill]
      const section = questions.slice(offset, end)
      offset = end
      return section.length === target[skill] && section.every(item => object(item) && item.skill === skill)
    })
    if (!sectionsMatch || offset !== questions.length) {
      issues.push(id + ': SECTION_ORDER_OR_COUNT')
    }
    for (const item of questions) {
      if (!object(item) || !text(item.id) || !text(item.prompt) ||
          !Array.isArray(item.options) || item.options.length !== 3 || !item.options.every(text) ||
          new Set(item.options.map(normalize)).size !== 3 ||
          ![0, 1, 2].includes(Number(item.correct)) || typeof item.correct !== 'number' ||
          !text(item.explanation) || !recordedRights(item.source)) {
        issues.push(id + ': QUESTION_RIGHTS_OR_RUBRIC_MISSING')
        continue
      }
      const { passage, audio } = item
      const label = id + '/' + item.id
      if (seenQuestionIds.has(item.id)) issues.push(label + ': DUPLICATE_ID')
      seenQuestionIds.add(item.id)
      if (item.skill === 'reading') {
        if (!text(passage) || !recordedRights(item.passageSource)) issues.push(label + ': PASSAGE_RIGHTS_MISSING')
        else if (repeatedInAnotherSet(seenPassages, normalize(passage), id)) issues.push(label + ': PASSAGE_REUSED')
      }
      if (item.skill === 'listening') {
        if (!object(audio) || audio.kind !== 'natural' || !text(audio.takeId) ||
            !text(audio.sha256) || !sha256.test(audio.sha256) || !text(audio.transcript) ||
            !recordedRights(audio.source) || !recordedRights(audio.transcriptSource)) {
          issues.push(label + ': NATURAL_AUDIO_OR_RIGHTS_MISSING')
        } else {
          naturalTracks.add(audio.sha256)
          if (repeatedInAnotherSet(seenTracks, audio.sha256, id)) issues.push(label + ': AUDIO_REUSED')
          if (repeatedInAnotherSet(seenTranscripts, normalize(audio.transcript), id)) issues.push(label + ': TRANSCRIPT_REUSED')
        }
      }
      const context = text(passage) ? passage : object(audio) && text(audio.transcript) ? audio.transcript : ''
      const fingerprint = mockReviewDigest([normalize(context), normalize(item.prompt), item.options.map(normalize).sort()])
      if (seenQuestions.has(fingerprint)) issues.push(label + ': DUPLICATE_QUESTION')
      seenQuestions.add(fingerprint)
    }
    if (!recordedApproval(set.review, expectedReview)) issues.push(id + ': REVISION_REVIEW_PENDING')
    if (issues.length === start) reviewedSets++
  }
  return { sets: sets.length, reviewedSets, naturalRecordings: naturalTracks.size, issues }
}
