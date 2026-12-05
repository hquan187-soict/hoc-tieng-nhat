import type { ContentEntry, ContentPack } from './index.ts'

export const exerciseKinds = ['jp-vn', 'vn-jp', 'kana', 'listening', 'dictation', 'cloze', 'conjugation',
  'pair', 'reorder', 'correction', 'context'] as const
type Kind = typeof exerciseKinds[number]
export const exerciseLabels: Record<Kind, string> = {
  'jp-vn': 'Nhật → Việt', 'vn-jp': 'Việt → Nhật', kana: 'Đọc kana', listening: 'Nghe và chọn',
  dictation: 'Nghe và viết', cloze: 'Điền chỗ trống', conjugation: 'Chia động từ', pair: 'Phân biệt',
  reorder: 'Xếp từ', correction: 'Sửa lỗi', context: 'Áp dụng ngữ cảnh',
}
type Template = 'recall' | 'polite-negative'
export type Question = {
  id: string
  unitId: string
  kind: Kind
  prompt: string
  answers: string[]
  explanation: string
  hints: [string, string]
  choices?: string[]
  tokens?: string[]
  audio?: string
  template?: Template
}

export type Exercise = Question & { revisionId: string; version: number }
export type Outcome = 'correct_independent' | 'correct_assisted' | 'incorrect' | 'ungradable'
export const outcomeLabels: Record<Outcome, string> = {
  correct_independent: 'Đúng độc lập', correct_assisted: 'Có trợ giúp', incorrect: 'Chưa đúng', ungradable: 'Chưa chấm',
}

const recognition = new Set<Kind>(['listening', 'pair', 'context'])
const fields = new Set(['id', 'unitId', 'kind', 'prompt', 'answers', 'explanation', 'hints', 'choices', 'tokens', 'audio', 'template'])
export const answerKey = (input: string) => input.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
const validText = (input: unknown): input is string =>
  typeof input === 'string' && input.length <= 500 && input.trim().length > 0

export function isQuestion(input: unknown, entry: ContentEntry): input is Question {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => !fields.has(key))) return false
  const q = input as Question
  const strings = (value: unknown, min: number, max: number): value is string[] =>
    Array.isArray(value) && value.length >= min && value.length <= max && value.every(validText)
  if (typeof q.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(q.id) ||
      !entry.senses.some(({ unitId }) => unitId === q.unitId) || !exerciseKinds.includes(q.kind) ||
      !validText(q.prompt) || !validText(q.explanation) || !strings(q.answers, 1, 8) || !strings(q.hints, 2, 2)) return false
  const unique = (values: string[]) => new Set(values.map(answerKey)).size === values.length
  if (!unique(q.answers)) return false
  if (recognition.has(q.kind)) {
    if (!strings(q.choices, 2, 8) || !unique(q.choices) ||
        q.answers.some((answer) => !q.choices!.map(answerKey).includes(answerKey(answer)))) return false
  } else if (q.choices !== undefined) return false
  if (q.kind === 'reorder') {
    if (!strings(q.tokens, 2, 12) || q.tokens.some((token) => /\s/.test(token))) return false
    const bank = [...q.tokens].sort().join(' ')
    if (q.answers.some((answer) => answer.split(' ').sort().join(' ') !== bank)) return false
  } else if (q.tokens !== undefined) return false
  if (q.kind === 'dictation' || q.kind === 'listening') {
    if (!validText(q.audio)) return false
  } else if (q.audio !== undefined) return false
  if (q.template === 'recall') return q.kind === 'vn-jp' && q.answers[0] === entry.text
  if (q.template === 'polite-negative') {
    return q.kind === 'conjugation' && entry.text.endsWith('ます') && q.answers[0] === entry.text.slice(0, -2) + 'ません'
  }
  return q.template === undefined
}

export function exercises(pack: ContentPack, includeInvalid = false): Exercise[] {
  return pack.entries.flatMap((entry) => (entry.questions ?? []).map((question) => ({
    ...question, version: pack.version, revisionId: `p06-${pack.version}-${question.id}`,
    prompt: question.template === 'recall'
      ? `Nhập từ tiếng Nhật cho “${entry.senses.find(({ unitId }) => unitId === question.unitId)!.meaning.toLowerCase()}”.`
      : question.template === 'polite-negative' ? `Đổi ${entry.text} sang thể phủ định lịch sự.` : question.prompt,
  }))).filter((question) => includeInvalid || !pack.invalidQuestionRevisions?.includes(question.revisionId))
}

export function exerciseMode(question: Exercise) {
  return recognition.has(question.kind) ? 'recognition' : 'recall'
}

export function grade(question: Exercise, input: string, hints: number): Outcome {
  if (!question.answers.some((answer) => answerKey(answer) === answerKey(input))) return 'incorrect'
  return hints > 0 ? 'correct_assisted' : 'correct_independent'
}

export function reviewRating(question: Exercise, outcome: Outcome): 1 | 3 | null {
  if (exerciseMode(question) === 'recall') {
    if (outcome === 'correct_independent') return 3
    if (outcome === 'incorrect') return 1
  }
  return null
}

export function isNearAnswer(question: Exercise, input: string): boolean {
  const value = [...answerKey(input)]
  if (value.length < 3) return false
  return question.answers.some((answer) => {
    const target = [...answerKey(answer)]
    if (Math.abs(value.length - target.length) > 1) return false
    const first = value.findIndex((part, index) => part !== target[index])
    const index = first === -1 ? value.length : first
    const remainder = value.slice(index)
    const expected = target.slice(index)
    const same = (a: string[], b: string[]) => a.join('') === b.join('')
    if (value.length > target.length) return same(remainder.slice(1), expected)
    if (value.length < target.length) return same(remainder, expected.slice(1))
    return first !== -1 && same(remainder.slice(1), expected.slice(1))
  })
}

// Transliteration is opt-in so typed Latin answers in Vietnamese are never rewritten.
export function kanaFromRomaji(input: string): string {
  const vowels = 'aiueo'
  const rows: Record<string, string> = {
    '': 'あいうえお', k: 'かきくけこ', s: 'さしすせそ', t: 'たちつてと', n: 'なにぬねの',
    h: 'はひふへほ', m: 'まみむめも', r: 'らりるれろ', g: 'がぎぐげご', z: 'ざじずぜぞ',
    d: 'だぢづでど', b: 'ばびぶべぼ', p: 'ぱぴぷぺぽ',
  }
  const syllables = new Map<string, string>(Object.entries({
    shi: 'し', chi: 'ち', tsu: 'つ', fu: 'ふ', ji: 'じ', ya: 'や', yu: 'ゆ', yo: 'よ', wa: 'わ', wo: 'を',
  }))
  for (const [prefix, row] of Object.entries(rows)) {
    for (const [index, vowel] of [...vowels].entries()) syllables.set(prefix + vowel, row[index])
  }
  for (const [prefix, kana] of Object.entries({ ky: 'き', sh: 'し', ch: 'ち', ny: 'に', hy: 'ひ', my: 'み',
    ry: 'り', gy: 'ぎ', j: 'じ', by: 'び', py: 'ぴ' })) {
    for (const [index, vowel] of [...'auo'].entries()) syllables.set(prefix + vowel, kana + 'ゃゅょ'[index])
  }
  const tokens = new RegExp([...syllables.keys()].sort((a, b) => b.length - a.length)
    .concat(["n'", 'n(?=n)', 'n(?![aeiouy])', '[a-z]+?']).join('|'), 'g')
  return input.toLowerCase().replace(/([bcdfghjkmprstz])\1/g, 'っ$1')
    .replace(tokens, (chunk) => syllables.get(chunk) ?? (chunk === 'n' || chunk === "n'" ? 'ん' : chunk))
}
