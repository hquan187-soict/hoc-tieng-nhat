export const levels = ['N5', 'N4', 'N3'] as const
export type Level = typeof levels[number]

export const kana = [
  { id: 'kana/hiragana', name: 'Hiragana',
    rows: ['あいうえお', 'かきくけこ', 'さしすせそ', 'たちつてと', 'なにぬねの', 'はひふへほ', 'まみむめも', 'やゆよ', 'らりるれろ', 'わをん'] },
  { id: 'kana/katakana', name: 'Katakana',
    rows: ['アイウエオ', 'カキクケコ', 'サシスセソ', 'タチツテト', 'ナニヌネノ', 'ハヒフヘホ', 'マミムメモ', 'ヤユヨ', 'ラリルレロ', 'ワヲン'] },
]
