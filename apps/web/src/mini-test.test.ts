import { expect, test } from 'vitest'
import { readCourse, readExtras, setMark, stampDate, stampKey } from './course'
import type { Slot } from './course'
import { entry, lesson } from './course-sample'
import { buildTest, grammarNote, isRight } from './mini-test'
import type { Sources } from './mini-test'
import { emptyWorkspace } from './workspace'

const words = ['v0', 'v1', 'v2', 'v3', 'v4'].map((id) => entry(id))
const grammar = { ...entry('g', 'N5', 'grammar'), text: 'は', formation: '私は学生です。',
  senses: [{ id: 'g', unitId: 'g', meaningKey: 'g', meaning: '「は」 — Chủ đề của câu. Nghĩa của câu là “Tôi là sinh viên”' }] }
const row = { id: 'l', level: 'N5', content: '水です。', question: '何ですか？', choices: ['水', '茶', '酒', '湯'], answer: '水', explanation: 'Vì có 水.' }
const sources: Sources = { entries: new Map([...words, grammar].map((item) => [item.id, item])), listening: new Map([['l', row]]),
  ruby: { g: '私[わたし]|{は}|学生[がくせい]|です。', l: '何[なん]ですか？|水[みず]|茶[ちゃ]|酒[さけ]|湯[ゆ]' }, pictures: { v0: 'A', v1: 'B', v2: 'C', v3: 'D' } }
const ids = words.map(({ id }) => id)
const slots: Slot[][] = [[{ k: 'words', ids }], [{ k: 'pictures', ids: ids.slice(0, 4) }],
  [{ k: 'reading', id: 'v0', o: ['れい', 'れ', 'らい', 'でい'] }], [{ k: 'type', id: 'v0' }, { k: 'type', id: 'v1' }],
  [{ k: 'blank', id: 'g', o: ['が', 'を', 'に'] }], [{ k: 'order', id: 'g' }], [{ k: 'listen', id: 'l' }]]
const build = (test = slots, random?: () => number, from = sources) => buildTest({ ...lesson(1, 'N5', ids), test }, from, random)

test('every kind of question knows its own answer and nothing else passes', () => {
  for (let round = 0; round < 30; round++) for (const item of build()!) {
    if ('pairs' in item) { expect([...item.right].sort()).toEqual(item.pairs.map((_, i) => i)); continue }
    expect(isRight(item, item.answer)).toBe(true)
    if ('options' in item) expect(item.options.filter((option) => isRight(item, option))).toHaveLength(1)
    if (item.k === 'order') {
      expect([...item.pieces].sort().join()).toBe(['私[わたし]', 'は', '学生[がくせい]', 'です。'].sort().join())
      expect(isRight(item, item.pieces.join(''))).toBe(false)
    }
  }
})

test('a word already asked about is not asked again while another is free', () => {
  for (let round = 0; round < 20; round++) expect(build()!.find(({ k }) => k === 'type')?.review).toEqual(['v1'])
})

test('a test that cannot be built in full is not offered', () => {
  expect(build([...slots, [{ k: 'listen', id: 'gone' }]])).toBeUndefined()
  expect(build(slots, undefined, { ...sources, pictures: {} })).toBeUndefined()
  expect(buildTest(lesson(1, 'N5', ids), sources)).toBeUndefined()
})

test('grammar meanings split into use and sentence', () => {
  expect(grammarNote(grammar)).toEqual({ use: 'Chủ đề của câu', sentence: 'Tôi là sinh viên' })
})

test('content from before the mini test still opens, and a broken test is left out', () => {
  const plain = lesson(1, 'N5', ids)
  expect(readCourse({ lessons: [plain] }, words)?.[0]).toMatchObject({ n: 1, items: ids })
  expect(readExtras(undefined)).toEqual({ ruby: {}, pictures: {} })
  const broken = readCourse({ lessons: [{ ...plain, test: [[{ k: 'new' }]], listening: 'l' }] }, words)?.[0]
  expect([broken?.test, broken?.listening]).toEqual([undefined, undefined])
})

test('a stamp keeps its first date', () => {
  const state = setMark(emptyWorkspace(), stampKey(3))
  expect(stampDate({ ...state, courseSync: { cursor: 0, at: { 'known:ga-3': 1766600000000 }, pending: {} } }, 3)?.getTime()).toBe(1766600000000)
  expect(setMark(state, stampKey(3))).toBe(state)
  expect(stampDate(state, 4)).toBeUndefined()
})
