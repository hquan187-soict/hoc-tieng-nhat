import type { ContentEntry } from '@htn/content'
import type { JapaneseSegment } from './Japanese'
import type { Level } from './curriculum-model'

/** Follow the level, always show, or hide the readings above kanji. */
export const rubyModes = { level: 'Theo cấp', all: 'Luôn hiện', none: 'Ẩn' } as const
export type RubyMode = keyof typeof rubyModes
/** The level each kanji is taught at. */
export type KanjiLevels = ReadonlyMap<string, Level>

const kanji = /[々\u4e00-\u9fff]/
const rank = (level: Level) => Number(level[1])

export function kanjiLevels(entries: ContentEntry[]): KanjiLevels {
  return new Map(entries.filter((entry) => entry.kind === 'kanji').map(({ text, level }) => [text, level]))
}

/** Reads `学生[がくせい]です`. The iPhone reads the same form. */
export function segments(markup: string): JapaneseSegment[] {
  return [...markup.matchAll(/([々\u4e00-\u9fff]+)\[([^\]]+)\]|[^[\]々\u4e00-\u9fff]+|[々\u4e00-\u9fff]+/g)]
    .map(([all, text, reading]) => text ? { text, reading } : { text: all })
}

export const plain = (markup: string) => markup.replace(/\[[^\]]*\]/g, '')

const hiragana = (text: string) => text.replace(/[ァ-ヶ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 96))

/** Puts a whole-word reading over the kanji only: 飲み and のみ give 飲[の]み. */
export function align(text: string, reading: string): string {
  const runs = text.match(/[々\u4e00-\u9fff]+|[^々\u4e00-\u9fff]+/g) ?? []
  if (!runs.some((run) => kanji.test(run))) return text
  const found = new RegExp('^' + runs.map((run) => kanji.test(run) ? '(.+?)'
    : hiragana(run).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('') + '$').exec(hiragana(reading))
  if (!found) return `${text}[${reading}]`
  let next = 1
  return runs.map((run) => kanji.test(run) ? `${run}[${found[next++]}]` : run).join('')
}

function taughtBelow(letter: string, level: Level, levels: KanjiLevels) {
  const taught = levels.get(letter)
  return taught !== undefined && rank(taught) > rank(level)
}

/** Drops the readings the learner no longer needs at this level. */
export function visible(parts: JapaneseSegment[], level: Level, mode: RubyMode, levels: KanjiLevels): JapaneseSegment[] {
  return parts.map(({ text, reading }) => mode === 'all' || mode === 'level' &&
    [...text].some((letter) => kanji.test(letter) && letter !== '々' && !taughtBelow(letter, level, levels)) ? { text, reading } : { text })
}

/** N5 learners meet words with later kanji in kana first, with the kanji small beside it. */
export function kanaFirst(text: string, level: Level, mode: RubyMode, levels: KanjiLevels) {
  return mode === 'level' && level === 'N5' &&
    [...text].some((letter) => kanji.test(letter) && letter !== '々' && levels.get(letter) !== 'N5')
}
