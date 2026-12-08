import type { ContentEntry } from '@htn/content'

export const levels = ['N5', 'N4', 'N3'] as const
export type Level = typeof levels[number]
export const paths = { jlpt: 'JLPT', textbook: 'Giáo trình', theme: 'Chủ đề' } as const
export type Path = keyof typeof paths

export const kana = [
  { id: 'kana/hiragana', name: 'Hiragana', goal: 'Nhận diện và đọc 46 chữ hiragana cơ bản.',
    rows: ['あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'やゆよ', 'らりるれろ', 'わをん'] },
  { id: 'kana/katakana', name: 'Katakana', goal: 'Nhận diện và đọc 46 chữ katakana cơ bản.',
    rows: ['アイウエオ', 'カキクケコ', 'サシスセソ', 'タチツテト', 'ナニヌネノ', 'ハヒフヘホ', 'マミムメモ', 'ヤユヨ', 'ラリルレロ', 'ワヲン'] },
]

const categories = { vocabulary: 'Từ vựng', kanji: 'Kanji', grammar: 'Ngữ pháp' }
const goals = {
  vocabulary: 'Nhận diện từ và tự nhớ nghĩa.',
  kanji: 'Nhận diện mặt chữ và cách đọc thường gặp.',
  grammar: 'Nhận diện cấu trúc và luyện vận dụng.',
}

type Mapping = { topic: string; textbook: string; requires?: string; optional?: boolean }
const fixtureMappings: Record<string, Mapping> = {
  'p04-fixture-vocab': { topic: 'Truyện mẫu / Nhân vật', textbook: 'Giáo trình giả · Ấn bản A · N5 · Bài 1', requires: kana[0].id },
  'p04-fixture-grammar': { topic: 'Truyện mẫu / Hành động', textbook: 'Giáo trình giả · Ấn bản A · N5 · Bài 2', requires: 'p04-fixture-vocab' },
  'p04-fixture-kanji': { topic: 'Truyện mẫu / Nhân vật', textbook: 'Giáo trình giả · Ấn bản A · N5 · Bài 1', optional: true },
}

export function curriculumEntries(entries: ContentEntry[], level: Level, path: Path) {
  const ids = new Set(entries.map(({ id }) => id))
  return entries.filter((entry) => entry.level === level).flatMap((entry) => {
    // Fixture provenance only. Reviewed textbook/topic mappings belong to P14.
    const mapping = entry.source.license === 'FIXTURE' && Object.hasOwn(fixtureMappings, entry.id) ? fixtureMappings[entry.id] : undefined
    if (path === 'textbook' && !mapping) return []
    const requires = mapping?.requires
    return [{
      entry, goal: goals[entry.kind], optional: mapping?.optional ?? false, requires,
      missingPrerequisite: Boolean(requires && !requires.startsWith('kana/') && !ids.has(requires)),
      group: path === 'textbook' ? mapping!.textbook :
        path === 'theme' ? mapping?.topic ?? `Kiến thức / ${categories[entry.kind]}` : `${level} / ${categories[entry.kind]}`,
    }]
  })
}
