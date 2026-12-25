import type { CSSProperties } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Stamp, Train } from './art'
import { contentLogin } from './content'
import { percent, stampDate } from './course'
import type { Lesson } from './course'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import { Held } from './Home'
import { Kana } from './Kana'
import { LessonDetail } from './Lesson'
import { MiniTest } from './MiniTest'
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
    const stamped = stampDate(workspace.state, item.n)
    const state = current ? `đang học, ${share}%` : share === 100 ? 'đã xong' : share ? `đã học ${share}%` : 'chưa học'
    return <li key={item.n}><Link className={current ? 'stop stop-current' : share === 100 ? 'stop stop-done' : 'stop'}
      to={'/lo-trinh/' + item.n} aria-label={`Bài ${item.n}, ${item.title}, ${state}${stamped ? ', có dấu ga' : ''}`}>
      {stamped ? <Stamp n={item.n} level={item.level} title={item.title} ja={item.ja} date={stamped} />
        : <b style={{ '--share': share + '%' } as CSSProperties}><span>{item.n}</span></b>}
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

export function LessonScreen({ study, workspace, test }: Props & { test?: boolean }) {
  const { n: param = '' } = useParams()
  if (param === '0') return <Kana />
  const lesson = study.course?.find(({ n }) => String(n) === param)
  if (!study.course) return <><h1>Bài {param}</h1><Notice study={study} /></>
  if (!lesson) return <><h1>Không có bài này</h1><Link to="/lo-trinh">Về Lộ trình</Link></>
  if (test) return <MiniTest lesson={lesson} study={study} workspace={workspace} />
  return <LessonDetail lesson={lesson} study={study} workspace={workspace} />
}
