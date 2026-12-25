import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Cat, Icon, Station, Train } from './art'
import { jumpTo, percent } from './course'
import type { Lesson } from './course'
import { levels } from './curriculum-model'
import type { Days } from './days'
import { defaultPlan, planModes } from './planner'
import type { Study } from './use-study'
import type { Workspace } from './workspace'

function dayName(date: Date) {
  return date.toLocaleDateString('vi', { weekday: 'long', day: 'numeric', month: 'numeric' })
}

function daysAway(offset: number) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return dayName(date)
}

export function Home({ study, workspace }: { study: Study; workspace: Workspace }) {
  const { lesson, days } = study
  const { state } = workspace
  const draft = Object.values(state.drafts).map((draft) => ({ ...draft, done: draft.results.length + Number(Boolean(draft.answer.saved)) }))
    .filter(({ done, questionIds }) => done < questionIds.length)
    .sort((a, b) => b.touchedAt - a.touchedAt)[0]
  return <div className="home">
    <section className="scene" data-level={lesson?.level ?? state.level ?? 'N5'}>
      <Station key={lesson?.n} level={lesson?.level ?? state.level ?? 'N5'} />
      <Sign study={study} />
    </section>
    <Held study={study} workspace={workspace} />
    {draft && <div className="strip"><span>Đang làm dở <b>{draft.title}</b>, câu {draft.done + 1} / {draft.questionIds.length}.</span>
      <Link to={`/hoc?nhap=${draft.id}`}>Làm tiếp</Link></div>}
    {(days || study.status === 'loading') && <div className="tickets">
      <Ticket title="Hôm qua" date={daysAway(-1)}>{days && <Yesterday {...days.yesterday} />}</Ticket>
      <Ticket title="Hôm nay" date={daysAway(0)} now>{days && <Today {...days.today} lesson={lesson} plan={state.plan ?? defaultPlan} />}</Ticket>
      <Ticket title="Ngày mai" date={daysAway(1)}>{days && <Tomorrow {...days.tomorrow} />}</Ticket>
    </div>}
    <Lines study={study} />
  </div>
}

export function Lines({ study: { course, progress } }: { study: Study }) {
  return course && <section className="panel" aria-labelledby="lines-title">
      <h2 id="lines-title">Tiến độ ba tuyến</h2>
      <ul className="lines">{levels.map((level) => {
        const lessons = course.filter((item) => item.level === level)
        const value = percent(lessons.flatMap(({ items }) => items), progress.learned)
        return lessons.length > 0 && <li key={level} data-level={level}><Link to={'/lo-trinh?tuyen=' + level}>
          <Train level={level} /><b className="line-tag">{level}</b>
          <progress aria-label={'Đã học ở ' + level} max={100} value={value} />
          <span><strong>{value}%</strong> đã học</span>
        </Link></li>
      })}</ul>
    </section>
}

export function Held({ study: { course, held, progress }, workspace }: { study: Study; workspace: Workspace }) {
  if (!course || !held) return null
  return <div className="strip">
    <span>Đang giữ chỗ ở <b>{held.level} bài {held.n}</b> · {held.title}. Thẻ cũ vẫn được nhắc ôn.</span>
    <button type="button" onClick={() => workspace.apply((prior) => jumpTo(prior, course, progress, held.n))}>Quay lại bài {held.n}</button>
  </div>
}

function Sign({ study: { status, course, lesson, progress, retry } }: { study: Study }) {
  if (status === 'loading') return <Board title="Đang tải bài học…" waiting />
  if (status === 'guest') return <Board title="Đăng nhập để xem bài đang học">
    <Link className="primary" to="/ca-nhan">Đăng nhập</Link><Link className="button" to="/luyen-jlpt">Luyện đề</Link></Board>
  if (status === 'offline') return <Board title="Mất kết nối"><p>Chưa tải được bài. Kết nối lại để học.</p></Board>
  if (status === 'failed') return <Board title="Chưa tải được bài">
    <button type="button" className="primary" onClick={retry}>Tải lại</button></Board>
  if (status === 'empty') return <Board title="Chưa phát hành học liệu"><p>Bài học sẽ hiện ở đây sau khi phát hành.</p></Board>
  if (!course) return <Board title="Học liệu chưa chia bài"><Link className="primary" to="/on-tap">Ôn tập</Link></Board>
  if (!lesson) return <Board title="Bạn đã đi hết ba tuyến">
    <Link className="primary" to="/on-tap">Ôn tập</Link><Link className="button" to="/lo-trinh">Xem lại lộ trình</Link></Board>
  const at = course.indexOf(lesson)
  const [before, after] = [course[at - 1], course[at + 1]]
  return <Board above={`Bạn đang ở ${lesson.level}, bài ${lesson.n}`} title={lesson.title} ja={lesson.ja} ends={<>
    <span>{before ? <><Link to={'/lo-trinh/' + before.n}>← Bài {before.n}</Link><small>{before.title}</small></> : 'Ga đầu tuyến'}</span>
    <span>{after ? <><Link to={'/lo-trinh/' + after.n}>Bài {after.n} →</Link><small>{after.title}</small></> : 'Ga cuối tuyến'}</span>
  </>}>
    <Link className="primary" to={'/on-tap?bai=' + lesson.n}>{progress.learned.size ? 'Học tiếp' : 'Học'} bài {lesson.n}</Link>
    <Link className="button" to="/lo-trinh">Đổi bài khác</Link>
  </Board>
}

export function Board({ above, title, ja, ends, waiting, children }: {
  above?: string; title: string; ja?: string; ends?: ReactNode; waiting?: boolean; children?: ReactNode
}) {
  return <>
    <div className={waiting ? 'sign sign-waiting' : 'sign'} role={waiting ? 'status' : undefined}>
      <div className="sign-face">{above && <p>{above}</p>}<h1>{title}</h1>{ja && <p lang="ja">{ja}</p>}</div>
      <div className="sign-band" />
      {ends && <div className="sign-ends">{ends}</div>}
    </div>
    {children && <div className="scene-actions">{children}</div>}
  </>
}

function Ticket({ title, date, now, children }: { title: string; date: string; now?: boolean; children?: ReactNode }) {
  return <section className={now ? 'ticket ticket-now' : 'ticket'}>
    <header><h2>{title}</h2><span>{date}</span></header>
    {children || <p>Đang tải…</p>}
  </section>
}

function Yesterday({ lesson, fresh, reviewed, forgotten, lastStudied }: Days['yesterday']) {
  if (!reviewed) return lastStudied
    ? <><h3>Hôm qua nghỉ</h3><p>Lần học gần nhất là {dayName(new Date(lastStudied + 'T00:00'))}.</p></>
    : <><h3>Chưa có lượt học nào</h3><p>Học vài thẻ hôm nay, mai bạn sẽ thấy lại ở đây.</p></>
  return <>
    {lesson && <h3>Bài {lesson.n} · {lesson.title}</h3>}
    {fresh.length > 0 && <p className="chips" lang="ja">{fresh.map((word) => <span key={word}>{word}</span>)}</p>}
    <p>Đã học {reviewed} thẻ{forgotten ? `, quên ${forgotten}. Thẻ quên đã vào lịch ôn.` : ', không quên thẻ nào.'}</p>
  </>
}

function Today({ review, again, words, kanji, grammar, lesson, plan }: Days['today'] & { lesson?: Lesson; plan: typeof defaultPlan }) {
  const rows = [
    { to: '/on-tap?the=15', label: 'Ôn thẻ đến hạn', ...review },
    ...lesson ? [
      { to: `/on-tap?bai=${lesson.n}&loai=tu`, label: 'Từ mới bài ' + lesson.n, ...words },
      { to: `/on-tap?bai=${lesson.n}&loai=kanji`, label: 'Kanji mới', ...kanji },
      { to: `/on-tap?bai=${lesson.n}&loai=ngu-phap`, label: 'Ngữ pháp mới', ...grammar },
    ].filter(({ total }) => total > 0) : [],
  ]
  return <>
    <ul className="todo">{rows.map(({ to, label, done, total }) => <li key={label}><Link to={to}>
      <i className={done >= total ? 'done' : undefined}>{done >= total && <Icon name="check" />}<span className="sr">{done >= total ? 'Xong' : 'Chưa xong'}</span></i>
      <span>{label}</span> <b>{total ? `${done}/${total}` : 'hết'}</b>
    </Link></li>)}</ul>
    {plan.newCap === 0 && <p>Chế độ {planModes[plan.mode].label} không thêm mục mới.</p>}
    {again > 0 && <p><Link to="/on-tap?the=15">{again} thẻ vừa học cần xem lại</Link></p>}
    <p>Có thời gian thì <Link to={lesson?.listening?.length ? `/lo-trinh/${lesson.n}?phan=nghe` : '/hoc/ky-nang?ky-nang=nghe'}>nghe một đoạn ngắn</Link>.</p>
  </>
}

function Tomorrow({ due, fresh, lesson }: Days['tomorrow']) {
  return <>
    <h3>{lesson ? `Bài ${lesson.n} · ${lesson.title}` : 'Chỉ còn ôn tập'}</h3>
    <p>Dự kiến {due} thẻ đến hạn{fresh ? ` và ${fresh} mục mới` : ''}.</p>
    <Cat />
  </>
}
