import type { ContentEntry } from '@htn/content'
import { answerKey, kanaFromRomaji } from '@htn/content'
import type { Extras, Lesson, Slot } from './course'
import { plain } from './furigana'

export const PASS = 8
export type Listening = { id: string; level: string; content: string; question: string; choices: string[]; answer: string; explanation: string }
export type Sources = Extras & { entries: ReadonlyMap<string, ContentEntry>; listening: ReadonlyMap<string, Listening> }

export type Pair = { entry: ContentEntry; picture?: string }
type Base = { ask: string; why: string; review: string[] }
export type Question = Base & (
  | { k: 'words'; pairs: Pair[]; right: number[] }
  | { k: 'pictures'; pairs: Pair[]; right: number[] }
  | { k: 'reading'; entry: ContentEntry; options: string[]; answer: string }
  | { k: 'type'; entry: ContentEntry; answer: string }
  | { k: 'blank'; before: string; after: string; meaning: string; options: string[]; answer: string }
  | { k: 'order'; meaning: string; pieces: string[]; answer: string }
  | { k: 'listen'; clip: string; prompt: string; options: string[]; answer: string }
)

/** Grammar meanings read `「へ」 — Hướng di chuyển. Nghĩa của câu là “Tôi đi về phía ga”`. */
export function grammarNote({ senses: [{ meaning }] }: ContentEntry) {
  const [head, sentence] = meaning.split(' Nghĩa của câu là “')
  return { use: head.replace(/^「[^」]*」 — /, '').replace(/\.$/, ''), sentence: sentence?.replace(/”\.?$/, '') ?? '' }
}

export function listeningText({ ruby }: Extras, { id, question, choices }: Listening) {
  const [prompt, ...options] = ruby[id]?.split('|') ?? []
  return options.length === choices.length ? { prompt, options } : { prompt: question, options: choices }
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const rest = [...list]
  return list.map(() => rest.splice(Math.floor(random() * rest.length), 1)[0])
}

function question(slot: Slot, sources: Sources, random: () => number): Question | undefined {
  if (slot.k === 'words' || slot.k === 'pictures') {
    const pairs = slot.ids.flatMap((id) => {
      const entry = sources.entries.get(id)
      const picture = sources.pictures[id]
      return entry && (slot.k === 'words' || picture) ? [{ entry, picture }] : []
    })
    return pairs.length < 3 ? undefined : { k: slot.k, pairs, right: shuffle(pairs.map((_, i) => i), random), review: slot.ids,
      ask: slot.k === 'words' ? 'Nối từ với nghĩa' : 'Nối hình với từ', why: 'Các từ này đều nằm trong phần Từ vựng của bài.' }
  }
  if (slot.k === 'listen') {
    const row = sources.listening.get(slot.id)
    if (!row) return undefined
    const { prompt, options } = listeningText(sources, row)
    return { k: 'listen', clip: row.id, prompt, options: shuffle(options, random), answer: row.answer,
      ask: 'Nghe rồi chọn', why: row.explanation, review: [] }
  }
  const entry = sources.entries.get(slot.id)
  if (!entry) return undefined
  if (slot.k === 'reading' || slot.k === 'type') {
    const answer = entry.readings[0]
    const base = { entry, answer, why: `${entry.text} đọc là ${answer}.`, review: [entry.id] }
    return !answer ? undefined : slot.k === 'type' ? { ...base, k: 'type', ask: 'Gõ cách đọc' }
      : { ...base, k: 'reading', ask: 'Phần gạch chân đọc thế nào?', answer: slot.o[0], options: shuffle(slot.o, random) }
  }
  const markup = sources.ruby[entry.id]
  if (!markup) return undefined
  const { use, sentence } = grammarNote(entry)
  const base = { meaning: sentence, why: `${entry.text}: ${use}.`, review: [entry.id] }
  if (slot.k === 'order') {
    const pieces = markup.replace(/[{}]/g, '').split('|')
    let mixed = shuffle(pieces, random)
    // A shuffle can land on the answer itself.
    if (mixed.join() === pieces.join()) mixed = [...pieces.slice(1), pieces[0]]
    return { ...base, k: 'order', ask: 'Xếp thành câu', pieces: mixed, answer: pieces.join('') }
  }
  const [before, answer, after] = markup.replace(/\|/g, '').split(/[{}]/)
  return answer === undefined ? undefined : { ...base, k: 'blank', ask: 'Điền chỗ trống', before, after, answer, options: shuffle([answer, ...slot.o], random) }
}

/** Draws one question for each place, without asking about the same item twice in a row of single questions. */
export function buildTest(lesson: Lesson, sources: Sources, random = Math.random): Question[] | undefined {
  const used = new Set<string>()
  const questions = (lesson.test ?? []).flatMap((slot) => {
    const ready = slot.flatMap((choice) => question(choice, sources, random) ?? [])
    const fresh = ready.filter((item) => item.k === 'words' || item.k === 'pictures' || !item.review.some((id) => used.has(id)))
    const pool = fresh.length ? fresh : ready
    const picked = pool[Math.floor(random() * pool.length)]
    if (picked && picked.k !== 'words' && picked.k !== 'pictures') for (const id of picked.review) used.add(id)
    return picked ?? []
  })
  // Fewer questions than the content planned would change what a stamp is worth.
  return questions.length && questions.length === lesson.test?.length ? questions : undefined
}

/** One spelling for hiragana, katakana and romaji. づ and ず, ぢ and じ sound the same, so typing either is fine. */
function typed(input: string) {
  return kanaFromRomaji(answerKey(input)).replace(/[ァ-ヶ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 96))
    .replace(/\s/g, '').replace(/づ/g, 'ず').replace(/ぢ/g, 'じ')
}

export function isRight(item: Question, input: string) {
  if (item.k === 'words' || item.k === 'pictures') return false
  if (item.k === 'type') return item.entry.readings.some((reading) => typed(reading) === typed(input))
  return plain(input) === plain(item.answer)
}
