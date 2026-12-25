import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { ContentEntry } from '@htn/content'
import { Icon } from './art'
import type { Level } from './curriculum-model'
import { read } from './Daily'
import { Japanese } from './Japanese'
import type { JapaneseSegment } from './Japanese'
import { align, kanaFirst, kanjiLevels, rubyModes, segments, visible } from './furigana'
import type { KanjiLevels, RubyMode } from './furigana'
import { speakJapanese } from './skills-speech'

const Setting = createContext<{ mode: RubyMode; levels: KanjiLevels; choose(mode: RubyMode): void }>(
  { mode: 'level', levels: new Map(), choose() {} })

/** One setting for every screen, kept on this device. */
export function RubyProvider({ entries, children }: { entries: ContentEntry[] | undefined; children: ReactNode }) {
  const [mode, set] = useState<RubyMode>(() => {
    const saved = read('htn-ruby')
    return saved === 'all' || saved === 'none' ? saved : 'level'
  })
  const levels = useMemo(() => kanjiLevels(entries ?? []), [entries])
  const value = useMemo(() => ({ mode, levels, choose(next: RubyMode) {
    set(next)
    try { localStorage.setItem('htn-ruby', next) } catch { /* The choice lasts for this visit. */ }
  } }), [mode, levels])
  return <Setting.Provider value={value}>{children}</Setting.Provider>
}

export function RubyControl() {
  const { mode, choose } = useContext(Setting)
  return <div className="ruby-control"><small>Phiên âm</small>
    <div className="seg" role="group" aria-label="Phiên âm">{Object.entries(rubyModes).map(([id, label]) =>
      <button key={id} type="button" aria-pressed={mode === id} onClick={() => choose(id as RubyMode)}>{label}</button>)}</div></div>
}

/** A sentence written as `学生[がくせい]です`, or already cut into parts. */
export function Ruby({ text, level }: { text: string | JapaneseSegment[]; level: Level }) {
  const { mode, levels } = useContext(Setting)
  return <Japanese furigana segments={visible(typeof text === 'string' ? segments(text) : text, level, mode, levels)} />
}

/** A dictionary word. Single kanji cards keep their readings for the back. */
export function Word({ entry: { kind, text, readings, level } }: { entry: ContentEntry }) {
  const { mode, levels } = useContext(Setting)
  const reading = readings[0]
  if (kind !== 'vocabulary' || !reading || reading === text) return <span lang="ja">{text}</span>
  if (kanaFirst(text, level, mode, levels)) return <span lang="ja" className="kana-first">{reading} <small>{text}</small></span>
  const markup = align(text, reading)
  // A reading that does not line up with the kana sits over the whole word.
  return <Ruby text={markup === `${text}[${reading}]` ? [{ text, reading }] : markup} level={level} />
}

export function Say({ text }: { text: string }) {
  const [failed, setFailed] = useState(false)
  return <><button type="button" className="say" aria-label={'Nghe ' + text} onClick={() => {
    setFailed(!speakJapanese(text, 1, () => setFailed(true)))
  }}><Icon name="speaker" /></button>
    {failed && <span className="toast" role="status">Chưa có giọng Nhật trên máy.</span>}</>
}
