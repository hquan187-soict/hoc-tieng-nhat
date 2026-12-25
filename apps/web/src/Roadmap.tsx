import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import type { ContentEntry } from '@htn/content'
import { Icon, Train } from './art'
import { contentLogin } from './content'
import { jumpTo, markLesson, percent } from './course'
import type { Lesson } from './course'
import { kana, levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import { Held } from './Home'
import type { Study } from './use-study'
import type { Workspace } from './workspace'

type Props = { study: Study; workspace: Workspace }
const notices: Record<Study['status'], string> = {
  guest: contentLogin, loading: 'Đang tải lộ trình…', offline: 'Chưa tải được bài. Kết nối lại để học.',
  failed: 'Chưa tải được bài.', empty: 'Chưa phát hành học liệu.', ready: 'Học liệu chưa chia bài. Bạn vẫn có thể ôn thẻ.',
}

export function Notice({ study: { status, retry } }: { study: Study }) {
  return <div className="panel"><p role="status">{notices[status]}</p>
    {status === 'guest' ? <Link className="primary" to="/ca-nhan">Đăng nhập</Link>
      : status === 'failed' ? <button type="button" className="primary" onClick={retry}>Tải lại</button>
        : status === 'ready' ? <Link className="primary" to="/on-tap">Ôn tập</Link> : null}</div>
}

function groupsOf(lessons: Lesson[]) {
  const groups = new Map<number, Lesson[]>()
  for (const lesson of lessons) {
    const first = Math.floor((lesson.n - 1) / 10) * 10 + 1
    groups.set(first, [...groups.get(first) ?? [], lesson])
  }
  return [...groups]
}

export function Roadmap({ study, workspace }: Props) {
  const [params] = useSearchParams()
  const { course, lesson, progress } = study
  const level: Level = levels.find((item) => item === params.get('tuyen')) ?? lesson?.level ?? 'N5'
  const shown = course?.filter((item) => item.level === level) ?? []
  const stops = (lessons: Lesson[]) => lessons.map((item) => {
    const share = percent(item.items, progress.learned)
    const current = item.n === lesson?.n
    const state = current ? `đang học, ${share}%` : share === 100 ? 'đã xong' : share ? `đã học ${share}%` : 'chưa học'
    return <li key={item.n}><Link className={current ? 'stop stop-current' : share === 100 ? 'stop stop-done' : 'stop'}
      to={'/lo-trinh/' + item.n} aria-label={`Bài ${item.n}, ${item.title}, ${state}`}>
      <b style={{ '--share': share + '%' } as CSSProperties}><span>{item.n}</span></b>
      <span>{item.title}<small>{state}</small></span>
    </Link></li>
  })
  return <>
    <h1>Lộ trình</h1>
    <p>Bấm bài nào cũng vào học được, không bài nào bị khóa.</p>
    <Held study={study} workspace={workspace} />
    {!course ? <><Notice study={study} /><ul className="stops">{kanaStop}</ul></> : <div className="map">
      <nav className="shelf" aria-label="Chọn tuyến">{levels.map((item) => {
        const lessons = course.filter((row) => row.level === item)
        return lessons.length > 0 && <Link key={item} to={'/lo-trinh?tuyen=' + item} replace data-level={item}
          aria-current={item === level ? 'true' : undefined}>
          <Train level={item} />
          <span><b className="line-tag">{item}</b><strong>{percent(lessons.flatMap(({ items }) => items), progress.learned)}%</strong></span>
          <small>Bài {lessons[0].n}–{lessons.at(-1)!.n}</small>
        </Link>
      })}</nav>
      <section data-level={level} aria-labelledby="line-title">
        <h2 id="line-title">Tuyến {level}</h2>
        {shown.length > 30 ? groupsOf(shown).map(([first, lessons]) => <div key={first}>
          <h3>{`Bài ${first}–${first + 9}`}</h3><ul className="stops">{stops(lessons)}</ul></div>)
          : <ul className="stops">{level === 'N5' && kanaStop}{stops(shown)}</ul>}
      </section>
    </div>}
  </>
}

const kanaStop = <li key="kana"><Link className="stop" to="/lo-trinh/0" aria-label="Bảng chữ, Hiragana và Katakana">
  <b><span lang="ja">あ</span></b><span>Bảng chữ<small>Hiragana và Katakana</small></span></Link></li>

export function LessonScreen({ study, workspace }: Props) {
  const { n: param = '' } = useParams()
  if (param === '0') return <Kana />
  const lesson = study.course?.find(({ n }) => String(n) === param)
  if (!study.course) return <><h1>Bài {param}</h1><Notice study={study} /></>
  if (!lesson) return <><h1>Không có bài này</h1><Link to="/lo-trinh">Về Lộ trình</Link></>
  return <LessonDetail lesson={lesson} study={study} workspace={workspace} />
}

function Kana() {
  return <>
    <Link to="/lo-trinh">Về Lộ trình</Link>
    <h1>Bảng chữ</h1>
    {kana.map(({ id, name, rows }) => <section className="panel" key={id}><h2>{name}</h2>
      <ul className="kana" lang="ja">{rows.map((row) => <li key={row}>{[...row].map((letter) => <span key={letter}>{letter}</span>)}</li>)}</ul></section>)}
    <p>Đọc được bảng này thì các bài sau nhẹ hơn nhiều. Bảng chữ không tính vào tiến độ.</p>
  </>
}

const kinds = [['vocabulary', 'Từ vựng'], ['kanji', 'Kanji'], ['grammar', 'Ngữ pháp']] as const

function LessonDetail({ lesson, study: { pack, course, progress }, workspace }: Props & { lesson: Lesson }) {
  const navigate = useNavigate()
  const [asking, ask] = useState(false)
  const [message, notify] = useState('')
  const [busy, setBusy] = useState(false)
  const left = lesson.items.filter((id) => !progress.learned.has(id)).length
  const marked = lesson.items.some((id) => workspace.state.marks[id]?.known)
  const byId = new Map(pack?.entries.map((entry) => [entry.id, entry]))
  const entries = lesson.items.flatMap((id) => byId.get(id) ?? [])

  async function save(change: Parameters<Workspace['update']>[0], after?: () => void) {
    setBusy(true)
    notify('')
    try { await workspace.update(change); ask(false); after?.() }
    catch { notify('Chưa lưu được. Thử lại.') }
    finally { setBusy(false) }
  }

  return <div data-level={lesson.level}>
    <Link to={'/lo-trinh?tuyen=' + lesson.level}>Về Lộ trình</Link>
    <header className="lesson-head"><b className="line-tag">{lesson.level}</b>
      <div><p>Bài {lesson.n}</p><h1>{lesson.title} <span lang="ja">{lesson.ja}</span></h1></div></header>
    <progress aria-label="Đã học trong bài" max={lesson.items.length} value={lesson.items.length - left} />
    <p>Đã học {lesson.items.length - left}/{lesson.items.length} mục, {percent(lesson.items, progress.learned)}%</p>
    <div className="actions">
      {left > 0 && <button type="button" className="primary" disabled={busy} onClick={() => void save(
        (prior) => jumpTo(prior, course ?? [], progress, lesson.n), () => navigate('/on-tap?bai=' + lesson.n))}>Học bài này</button>}
      <Link className={left ? 'button' : 'primary'} to={'/on-tap?kiem-tra=' + lesson.n}>Kiểm tra nhanh {Math.min(10, lesson.items.length)} câu</Link>
      {left > 0 ? !asking && <button type="button" onClick={() => ask(true)}>Tôi đã biết bài này</button>
        : marked && <button type="button" disabled={busy} onClick={() => void save((prior) => markLesson(prior, lesson, false))}>Bỏ đánh dấu đã biết</button>}
    </div>
    {asking && <div className="strip" role="group" aria-label="Xác nhận đã biết">
      <span>Đánh dấu {left} mục là đã biết? Các mục này sẽ không vào phần từ mới nữa.</span>
      <span className="actions"><button type="button" disabled={busy} onClick={() => void save((prior) => markLesson(prior, lesson, true))}>Đánh dấu đã biết</button>
        <button type="button" className="ghost" onClick={() => ask(false)}>Thôi</button></span>
    </div>}
    {message && <p role="status">{message}</p>}
    {kinds.map(([kind, label]) => <EntryList key={kind} label={label} learned={progress.learned}
      entries={entries.filter((entry) => entry.kind === kind)} />)}
    <p>Muốn luyện thêm thì có <Link to="/hoc/ky-nang?ky-nang=doc">bài đọc</Link> và <Link to="/hoc/ky-nang?ky-nang=nghe">bài nghe</Link> {lesson.level}.</p>
  </div>
}

function EntryList({ label, entries, learned }: { label: string; entries: ContentEntry[]; learned: Set<string> }) {
  return entries.length > 0 && <section className="entry-list"><h2>{label} <small>{entries.length}</small></h2>
    <ul>{entries.map((entry) => <li key={entry.id}><Link to={'/kham-pha/' + entry.id}>
      <b lang="ja">{entry.text}</b>
      {entry.readings.some((reading) => reading !== entry.text) && <small lang="ja">{entry.readings.slice(0, 3).join('、')}</small>}
      <span>{entry.senses.map(({ meaning }) => meaning).join(' · ')}</span>
      {learned.has(entry.id) && <i><Icon name="check" /><span className="sr">Đã học</span></i>}
    </Link></li>)}</ul></section>
}
