import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { ContentEntry } from '@htn/content'
import { Icon, Stamp, Station } from './art'
import { Clip } from './Clip'
import { jumpTo, markLesson, percent, setMark, stampDate } from './course'
import type { Lesson } from './course'
import { lessonBatch } from './days'
import { Board } from './Home'
import { buildTest, grammarNote, listeningText, PASS } from './mini-test'
import { defaultPlan } from './planner'
import { Ruby, RubyControl, Say, Word } from './Ruby'
import { plain } from './furigana'
import type { Study } from './use-study'
import type { Workspace } from './workspace'

type Props = { lesson: Lesson; study: Study; workspace: Workspace }
const parts = [['tu', 'Từ vựng'], ['kanji', 'Kanji'], ['ngu-phap', 'Ngữ pháp'], ['nghe', 'Nghe']] as const
const kinds = { tu: 'vocabulary', kanji: 'kanji', 'ngu-phap': 'grammar' } as const

export function LessonDetail({ lesson, study, workspace }: Props) {
  const { pack, course, progress, days, sources } = study
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const part = parts.find(([id]) => id === params.get('phan'))?.[0] ?? 'tu'
  const [asking, ask] = useState(false)
  const [message, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const { state } = workspace
  const left = lesson.items.filter((id) => !progress.learned.has(id)).length
  const marked = lesson.items.some((id) => state.marks[id]?.known)
  const entries = lesson.items.flatMap((id) => sources.entries.get(id) ?? [])
  const clips = lesson.listening?.filter((id) => sources.listening.has(id)) ?? []
  const next = days && pack && lessonBatch({ ...study, days, entries: pack.entries, newCap: (state.plan ?? defaultPlan).newCap }, lesson)
  const count = next ? next.words + next.kanji + next.grammar : 0
  const stamped = stampDate(state, lesson.n)
  const testable = Boolean(buildTest(lesson, sources))
  const at = course?.indexOf(lesson) ?? 0
  const [before, after] = [course?.[at - 1], course?.[at + 1]]

  async function save(change: Parameters<Workspace['update']>[0], after?: () => void) {
    setBusy(true)
    notify('')
    try { await workspace.update(change); ask(false); after?.() }
    catch { notify('Chưa lưu được. Thử lại.') }
    finally { setBusy(false) }
  }

  return <div className="lesson" data-level={lesson.level}>
    <Link to={'/lo-trinh?tuyen=' + lesson.level}>Về Lộ trình</Link>
    <section className="scene scene-lesson"><Station level={lesson.level} />
      <Board above={`${lesson.level} · Bài ${lesson.n}`} title={lesson.title} ja={lesson.ja} ends={<>
        <span>{before ? <><Link to={'/lo-trinh/' + before.n}>← Bài {before.n}</Link><small>{before.title}</small></> : 'Ga đầu tuyến'}</span>
        <span>{after ? <><Link to={'/lo-trinh/' + after.n}>Bài {after.n} →</Link><small>{after.title}</small></> : 'Ga cuối tuyến'}</span></>} /></section>
    <div className="lead">
      <div className="actions">{left > 0 && <button type="button" className="primary" disabled={busy} onClick={() => void save(
        (prior) => jumpTo(prior, course ?? [], progress, lesson.n), () => navigate('/on-tap?bai=' + lesson.n))}>
        {study.lesson?.n === lesson.n && left < lesson.items.length && count ? `Học tiếp ${count} mục` : 'Học bài này'}</button>}
        <div><b>Đã học {lesson.items.length - left}/{lesson.items.length} mục, {percent(lesson.items, progress.learned)}%</b>
          {left > 0 && next && count > 0 && <small>{[[next.words, 'từ'], [next.kanji, 'kanji'], [next.grammar, 'ngữ pháp']]
            .filter(([amount]) => amount).map((row) => row.join(' ')).join(', ')}</small>}</div></div>
      <RubyControl />
    </div>
    <nav className="platforms" aria-label="Các phần của bài">{parts.map(([id, label], i) => {
      const own = id === 'nghe' ? clips : entries.filter(({ kind }) => kind === kinds[id]).map((entry) => entry.id)
      const done = own.filter((item) => id === 'nghe' ? state.marks[item]?.known : progress.learned.has(item)).length
      return own.length > 0 && <Link key={id} replace to={'?phan=' + id} aria-current={id === part ? 'true' : undefined}>
        <i aria-hidden="true">{i + 1}</i><b>{label}</b><small>{id === 'nghe' && own.length < 2 ? done ? 'đã nghe' : 'chưa nghe'
          : `${done}/${own.length} ${id === 'nghe' ? 'đã nghe' : 'đã học'}`}</small>
        <u style={{ width: done * 100 / own.length + '%' }} /></Link>
    })}</nav>
    {part === 'tu' ? <Words entries={entries.filter(({ kind }) => kind === 'vocabulary')} study={study} next={next?.words ?? 0} />
      : part === 'kanji' ? <Kanji entries={entries.filter(({ kind }) => kind === 'kanji')} words={entries} study={study} />
        : part === 'ngu-phap' ? <Grammar entries={entries.filter(({ kind }) => kind === 'grammar')} study={study} />
          : clips.length ? clips.map((id) => <Listening key={id} id={id} study={study} workspace={workspace} />) : <p>Bài này chưa có bài nghe.</p>}
    {part !== 'nghe' && entries.some(({ id, kind }) => kind === kinds[part] && !progress.learned.has(id)) && <div className="actions">
      <button type="button" disabled={busy} onClick={() => void save((prior) => jumpTo(prior, course ?? [], progress, lesson.n),
        () => navigate(`/on-tap?bai=${lesson.n}&loai=${part}`))}>Chỉ học {parts.find(([id]) => id === part)![1].toLowerCase()}</button></div>}
    {testable && <section className="pass">
      {stamped ? <Stamp n={lesson.n} level={lesson.level} title={lesson.title} ja={lesson.ja} date={stamped} /> : <div className="slot">Chỗ đóng<br />dấu ga</div>}
      <div><h2>{stamped ? 'Bạn đã có dấu ga này' : 'Mini test cuối bài'}</h2>
        <p>{lesson.test!.length} câu, khoảng 4 phút. Đúng {PASS} câu là được đóng dấu. Làm lúc nào cũng được, không cần học hết bài.</p></div>
      <Link className={left || stamped ? 'button' : 'primary'} to={`/lo-trinh/${lesson.n}/mini-test`}>{stamped ? 'Làm lại' : 'Làm mini test'}</Link></section>}
    <div className="actions">
      <Link className={left || testable && !stamped ? 'button' : 'primary'} to={'/on-tap?kiem-tra=' + lesson.n}>Kiểm tra nhanh {Math.min(10, lesson.items.length)} câu</Link>
      {left > 0 ? !asking && <button type="button" onClick={() => ask(true)}>Tôi đã biết bài này</button>
        : marked && <button type="button" disabled={busy} onClick={() => void save((prior) => markLesson(prior, lesson, false))}>Bỏ đánh dấu đã biết</button>}
    </div>
    {asking && <div className="strip" role="group" aria-label="Xác nhận đã biết">
      <span>Đánh dấu {left} mục là đã biết? Các mục này sẽ không vào phần từ mới nữa.</span>
      <span className="actions"><button type="button" disabled={busy} onClick={() => void save((prior) => markLesson(prior, lesson, true))}>Đánh dấu đã biết</button>
        <button type="button" className="ghost" onClick={() => ask(false)}>Thôi</button></span>
    </div>}
    {message && <p role="status">{message}</p>}
    <p>Muốn luyện thêm thì có <Link to="/hoc/ky-nang?ky-nang=doc">bài đọc</Link> và <Link to="/hoc/ky-nang?ky-nang=nghe">bài nghe</Link> {lesson.level}.</p>
  </div>
}

const Learned = () => <span className="learned"><Icon name="check" />Đã học</span>

export function Picture({ code }: { code: string }) {
  return <img className="picture" src={`/hinh/${code}.svg`} alt="" width="50" height="50" loading="lazy" />
}

export function WordRow({ entry, picture, children }: { entry: ContentEntry; picture?: string; children?: ReactNode }) {
  return <li><Link to={'/kham-pha/' + entry.id}><b><Word entry={entry} /></b><span>{entry.senses.map(({ meaning }) => meaning).join(' · ')}</span>{children}</Link>
    {picture && <Picture code={picture} />}<Say text={entry.text} /></li>
}

function Words({ entries, study: { progress, sources }, next }: { entries: ContentEntry[]; study: Study; next: number }) {
  const fresh = entries.filter(({ id }) => !progress.learned.has(id))
  return <>{[
    ['Từ mới tiếp theo', fresh.slice(0, next), 'Dễ và hay dùng xếp trước'],
    ['Còn lại', fresh.slice(next), ''],
    ['Đã học', entries.filter(({ id }) => progress.learned.has(id)), ''],
  ].map(([title, list, note]) => list.length > 0 && <section key={title as string} className="part">
    <h2>{title as string} <small>{list.length} từ{note && '. ' + note}</small></h2>
    <ul className="word-list">{(list as ContentEntry[]).map((entry) =>
      <WordRow key={entry.id} entry={entry} picture={sources.pictures[entry.id]}>{progress.learned.has(entry.id) && <Learned />}</WordRow>)}</ul></section>)}</>
}

function Kanji({ entries, words, study: { pack, progress } }: { entries: ContentEntry[]; words: ContentEntry[]; study: Study }) {
  // Words of this lesson come first, then easier or equal words from the rest.
  const pool = [...words, ...pack?.entries.filter(({ level }) => level >= (entries[0]?.level ?? 'N5')) ?? []].filter(({ kind }) => kind === 'vocabulary')
  return <section className="part"><h2>Kanji của bài <small>{entries.length} chữ</small></h2>
    <ul className="kanji-list">{entries.map((entry) => <li key={entry.id}>
      <Link className="kanji-box" lang="ja" to={'/kham-pha/' + entry.id}>{entry.text}</Link>
      <div><h3>{entry.senses[0].meaning}</h3><p lang="ja">{entry.readings.slice(0, 4).join('、')}</p>{progress.learned.has(entry.id) && <Learned />}</div>
      <ul>{[...new Set(pool.filter(({ text }) => text.includes(entry.text)))].slice(0, 2).map((word) =>
        <li key={word.id}><Word entry={word} /> <small>{word.senses[0].meaning}</small></li>)}</ul></li>)}</ul></section>
}

function Grammar({ entries, study: { progress, sources } }: { entries: ContentEntry[]; study: Study }) {
  return <section className="part"><h2>Mẫu câu của bài <small>{entries.length} mẫu</small></h2>
    <ul className="grammar-list">{entries.map((entry) => {
      const { use, sentence } = grammarNote(entry)
      return <li key={entry.id}><div><h3><Link lang="ja" to={'/kham-pha/' + entry.id}>{entry.text}</Link></h3><p>{use}</p>{progress.learned.has(entry.id) && <Learned />}</div>
        <div><p className="sentence"><Ruby text={(sources.ruby[entry.id] ?? entry.formation).replace(/[{}|]/g, '')} level={entry.level} /></p><p>{sentence}</p></div>
        <Say text={entry.formation} /></li>
    })}</ul></section>
}

function Listening({ id, study: { owner, release, sources }, workspace }: { id: string; study: Study; workspace: Workspace }) {
  const [picked, pick] = useState<string[]>([])
  const row = sources.listening.get(id)!
  const { prompt, options } = listeningText(sources, row)
  const level = row.level as Lesson['level']
  const right = picked.includes(row.answer)
  return <section className="part"><h2>Nghe và trả lời <small>Lời thoại hiện ra sau khi bạn chọn</small></h2>
    <div className="listening"><Clip owner={owner} release={release} id={id} title="Bài nghe của bài này" transcript={picked.length > 0} />
      <div><p className="sentence"><Ruby text={prompt} level={level} /></p>
        <div className="options">{options.map((option) => { const value = plain(option); return <button key={option} type="button" disabled={right}
          className={picked.includes(value) ? value === row.answer ? 'good' : 'miss' : undefined} onClick={() => {
            pick([...picked, value])
            if (value === row.answer) workspace.apply((prior) => setMark(prior, id))
          }}><Ruby text={option} level={level} /></button> })}</div>
        {picked.length > 0 && <p role="status">{right ? <><b>Đúng rồi.</b> {row.explanation}</> : <b>Chưa đúng. Đọc lời thoại rồi chọn lại nhé.</b>}</p>}
      </div></div></section>
}
