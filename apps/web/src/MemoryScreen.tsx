import { Cat, Departure, Icon } from './art'
import { Flashcards } from './Flashcards'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { exerciseMode, exercises } from '@htn/content'
import { reviewTimeMs } from '@htn/contracts'
import { PRIMARY_RATINGS } from '@htn/fsrs'
import type { MemoryProjection } from '@htn/fsrs'
import { accountRequest } from './auth'
import { contentLogin, loadPack, sensesByUnit } from './content'
import { lessonBatch } from './days'
import { WordRow } from './Lesson'
import type { Pick } from './pick-cards'
import { defaultPlan } from './planner'
import { reviewBoard } from './review'
import { Notice } from './Roadmap'
import type { useDaily } from './Daily'
import { SessionPanel } from './SessionPanel'
import type { useAccount } from './use-account'
import type { Study } from './use-study'
import { newStudyDraft, updateDraft } from './workspace'
import type { Workspace } from './workspace'

type Account = ReturnType<typeof useAccount>
const ratingLabels = ['','Học lại','Khó','Tốt','Dễ']
const dates = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
const rehab = {
  compare: 'So sánh hai mục đã nhầm.',
  unaided_recall: 'Thử nhớ lại trước khi mở gợi ý.',
  recall_practice: 'Ôn lại bằng một câu khác.',
}

const parts = [['vocabulary', 'tu', 'Từ vựng'], ['kanji', 'kanji', 'Kanji'], ['grammar', 'ngu-phap', 'Ngữ pháp']] as const
const counted = { vocabulary: 'words', kanji: 'kanji', grammar: 'grammar' } as const

function chosen(params: URLSearchParams, study: Study, state: Workspace['state']): Pick | undefined {
  const { course, days, pack } = study
  const only = parts.find(([, id]) => id === params.get('loai'))?.[0]
  if (params.has('the')) return { kind: 'due', limit: params.get('the') === '5' ? 5 : 15, only, fill: course ? undefined : state.level ?? 'N5' }
  const items = params.get('muc')
  if (items !== null) return { kind: 'items', items: items.split(',') }
  const check = params.get('kiem-tra')
  const found = course?.find(({ n }) => String(n) === (check ?? params.get('bai')))
  if (!found || !days || !pack) return undefined
  if (check !== null) return { kind: 'check', lesson: found }
  return { kind: 'lesson', lesson: found, ...lessonBatch({ ...study, days, entries: pack.entries,
    newCap: (state.plan ?? defaultPlan).newCap }, found, only && counted[only]) }
}

export function MemoryScreen({ study, daily, account, workspace, online }: { study: Study; daily: ReturnType<typeof useDaily>; account: Account; workspace: Workspace; online: boolean }) {
  const navigate = useNavigate()
  const { key } = useLocation()
  const [params] = useSearchParams()
  const [all, showAll] = useState(false)
  const [memory, setMemory] = useState<MemoryProjection>()
  const [retention, setRetention] = useState(90)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<ReactNode>('')
  const requestedConfig = useRef<{ retention: number; id: string } | undefined>(undefined)
  const practiceRequest = useRef<AbortController | undefined>(undefined)
  const [practiceNotice, setPracticeNotice] = useState<{ unitId: string; message: ReactNode }>()

  function update(data: Awaited<ReturnType<Account['memory']>>) {
    if (data) {
      setMemory(data.memory)
      setRetention(Math.round(data.memory.config.retention * 100))
      if (data.status === 401 || data.status === 403) {
        setStatus(<>Lượt ôn vẫn được giữ trên máy. <Link to="/ca-nhan">Vào Tài khoản</Link> để đăng xuất rồi đăng nhập lại.</>)
      } else if (data.status !== 200) {
        setStatus('Chưa đồng bộ xong. Dữ liệu trên máy vẫn được giữ.')
      }
    }
  }

  useEffect(() => {
    let active = true
    account.memory().then((data) => {
      if (active) update(data)
    }, () => {
      if (active) setStatus('Chưa đọc được lịch sử cục bộ.')
    })
    return () => { active = false; practiceRequest.current?.abort(); practiceRequest.current = undefined }
  }, [account.owner?.ownerId])

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setStatus('')
    try {
      await action()
      update(await account.memory(true))
      requestedConfig.current = undefined
    } catch {
      setStatus('Yêu cầu chưa hoàn tất. Thử đồng bộ để kiểm tra lịch sử.')
    } finally {
      setBusy(false)
    }
  }

  async function practice(unit: MemoryProjection['units'][number], later: boolean) {
    if (!online || !workspace.ready || practiceRequest.current) return
    const unitId = unit.memoryUnitId
    const notice = (message: ReactNode) => setPracticeNotice({ unitId, message })
    if (!account.owner) { notice(contentLogin); return }
    const request = new AbortController()
    practiceRequest.current = request
    notice('Đang tìm câu luyện thay thế…')
    try {
      const [pack, history] = await Promise.all([loadPack(account.owner), account.exerciseHistory()])
      if (request.signal.aborted) return
      const events = new Map(history.map(({ event }) => [event.eventId.toLowerCase(), event]))
      const originals = unit.history.filter((row) => !row.invalidated && row.atMs !== null && row.mode === 'recall'
        && (row.outcome === 'incorrect' || row.outcome === 'correct_assisted')).map(({ eventId }) => {
        const event = events.get(eventId.toLowerCase())
        const prefix = `p06-${event?.contentVersion}-`
        return event?.questionRevisionId?.startsWith(prefix) ? event.questionRevisionId.slice(prefix.length) : undefined
      })
      // Without an original question ID, the same question could return in a newer release.
      const question = pack && originals.length && originals.every(Boolean)
        ? exercises(pack).find((item) => item.unitId === unitId && exerciseMode(item) === 'recall'
          && !originals.includes(item.id))
        : undefined
      if (!question) {
        notice('Chưa có câu luyện thay thế cho mục này.')
        return
      }

      const draft = { ...newStudyDraft([question], false, 'Luyện lại'), reviewPractice: true as const }
      let draftId = draft.id
      await workspace.update((prior) => {
        const existing = Object.values(prior.drafts).find((item) => item.reviewPractice
          && item.questionIds[0] === question.revisionId && !item.results.length)
        draftId = existing?.id ?? draft.id
        return existing ? prior : updateDraft(prior, draft)
      })
      if (request.signal.aborted) return
      const link = '/hoc?nhap=' + encodeURIComponent(draftId)
      if (later) notice(<>Đã lưu bài luyện. <Link to={link}>Mở bài đã lưu</Link></>)
      else navigate(link)
    } catch {
      if (!request.signal.aborted) notice('Chưa chuẩn bị được bài luyện. Hãy thử lại.')
    } finally {
      if (practiceRequest.current === request) practiceRequest.current = undefined
    }
  }

  if (['the', 'bai', 'kiem-tra', 'muc'].some((name) => params.has(name))) {
    if (study.status !== 'ready') return <><h1>Ôn tập</h1><Notice study={study} /></>
    const pick = chosen(params, study, workspace.state)
    if (pick) return <Flashcards key={key} account={account} study={study} workspace={workspace} pick={pick} />
    return <><h1>Ôn tập</h1>{study.course ? <p role="status">Không có bài này.</p> : <Notice study={study} />}<Link to="/lo-trinh">Về Lộ trình</Link></>
  }
  const latest = memory?.units.flatMap(({ history }) => history)
    .filter((event) => event.applied && !event.pending)
    .sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0))[0]

  const names = sensesByUnit(study.pack?.entries)
  const nameOf = (id: string) => {
    const found = names.get(id)
    return found ? <><bdi lang="ja">{found.entry.text}</bdi> {found.sense.meaning}</> : id
  }
  const attention = memory?.units.filter(({ evidence }) => evidence.rehabilitation) ?? []
  const board = memory && reviewBoard(study.pack?.entries ?? [], memory.units, daily.now)

  return (
    <div className="review">
      {account.owner && board ? <Board study={study} board={board} /> : <><h1>Ôn tập</h1>
        {account.owner ? <p role="status">{status || 'Đang đọc lịch ôn…'}</p> : <p><Link to="/ca-nhan">Đăng nhập để đồng bộ lịch sử ôn</Link></p>}</>}
      <details className="panel fold"><summary>Kế hoạch bài tập</summary>
        <SessionPanel study={study} workspace={workspace} daily={daily} online={online} /></details>
      {attention.length > 0 && <details className="panel fold"><summary>Cần chú ý <small>{attention.length} mục</small></summary>
        <ul className="attention">{attention.map((unit) => <li key={unit.memoryUnitId}>
          <h3>{nameOf(unit.memoryUnitId)}</h3>
          <p>{rehab[unit.evidence.rehabilitation!]} {unit.evidence.incorrect} sai · {unit.evidence.assisted} có gợi ý</p>
          {unit.evidence.confusions.map((pair) => <p key={pair.memoryUnitId}>
            Nhầm với {nameOf(pair.memoryUnitId)} · {pair.count} lần · lần cuối {dates.format(pair.lastAtMs)}</p>)}
          <div className="actions">
            <button type="button" disabled={!online || !workspace.ready} onClick={() => void practice(unit, false)}>Luyện ngay</button>
            <button type="button" disabled={!online || !workspace.ready} onClick={() => void practice(unit, true)}>Luyện sau</button>
          </div>
          {practiceNotice?.unitId === unit.memoryUnitId && <p role="status">{practiceNotice.message}</p>}
        </li>)}</ul>
      </details>}
      <details className="panel fold"><summary>Lịch sử ôn</summary>
        {board && <ul className="days">{board.history.map(({ day, cards, missed }, i) => <li key={day}>
          <b>{i === 0 ? 'Hôm nay' : i === 1 ? 'Hôm qua' : weekday(new Date(day + 'T00:00'), 'long')}</b>
          <span>{cards ? `${cards} thẻ, nhớ ${cards - missed}` : i ? 'Nghỉ' : 'Chưa ôn thẻ nào'}</span></li>)}</ul>}
        {account.owner && <><div className="actions knowledge-detail">
          <button type="button" disabled={busy || !online} onClick={() => void run(async () => {})}>Đồng bộ lịch sử</button>
          {latest && <button type="button" disabled={busy || !online} onClick={() => void run(() =>
            accountRequest('sync/memory/undo', account.owner, { eventId: latest.eventId }))}>Hoàn tác lượt ôn mới nhất</button>}
        </div>
        <details><summary>Đổi mục tiêu ghi nhớ</summary>
          <form className="fields" onSubmit={(event) => {
            event.preventDefault()
            const id = requestedConfig.current?.retention === retention ? requestedConfig.current.id : crypto.randomUUID()
            requestedConfig.current = { retention, id }
            void run(() => accountRequest('sync/memory/config', account.owner, { configId: id, retention: retention / 100 }))
          }}>
            <label className="field">Mục tiêu ghi nhớ (%)
              <input type="number" min="70" max="97" step="1" required value={retention}
                onChange={(event) => setRetention(Number(event.target.value))} />
            </label>
            <button disabled={busy || !online}>Lưu mục tiêu</button>
          </form></details></>}
        {status && <p role="status">{status}</p>}
        {!memory?.units.length ? <div className="empty"><Cat /><p>Chưa có lịch sử ôn. Học vài thẻ là có.</p></div>
          : <details onToggle={(event) => { if (event.target === event.currentTarget) showAll(event.currentTarget.open) }}>
            <summary>Xem từng mục</summary>
            {all && memory.units.map((unit) => <article key={unit.memoryUnitId} className="history">
              <h3 className="source-reference">{nameOf(unit.memoryUnitId)}</h3>
              {unit.card && <p>Đến hạn {dates.format(unit.card.dueMs)} · {unit.card.reps} lượt đã tính</p>}
              <p>{unit.evidence.incorrect} sai · {unit.evidence.assisted} có gợi ý · {unit.evidence.opportunities} lượt gọi nhớ</p>
              <ul>{unit.preview.filter(({ rating }) => PRIMARY_RATINGS.some((value) => rating === value)).map(({ rating, dueMs }) =>
                <li key={rating}>{ratingLabels[rating]} · {dates.format(dueMs)}</li>)}</ul>
              <details>
                <summary>Xem bốn mức và lịch sử</summary>
                <ul>{unit.preview.map(({ rating, dueMs }) => <li key={rating}>{ratingLabels[rating]} · {dates.format(dueMs)}</li>)}</ul>
                <ul>{unit.history.map((event) => (
                  <li key={event.eventId}>
                    {dates.format(reviewTimeMs(event.occurredAt))} · {event.atMs === null ? 'Chờ xử lý lệch giờ' : event.invalidated ? 'Đã vô hiệu' : event.applied ? 'Đã tính lịch' : 'Ngoài lịch gọi nhớ'}
                    {event.pending ? ' · Chờ đồng bộ' : ''}
                  </li>
                ))}</ul>
              </details>
            </article>)}
          </details>}
      </details>
    </div>
  )
}

const weekday = (date: Date, form: 'long' | 'short') =>
  date.toLocaleDateString('vi', form === 'short' ? { weekday: 'short' } : { weekday: 'long', day: 'numeric', month: 'numeric' })

/** A departure board: what is due now, what comes in the next seven days, and the words that keep slipping. */
function Board({ study: { lesson, sources, course }, board: { due, weak, week } }: { study: Study; board: ReturnType<typeof reviewBoard> }) {
  const [part, choose] = useState<typeof parts[number]>()
  const count = Math.min(15, due[part?.[0] ?? 'all'])
  const most = Math.max(1, ...week)
  const days = week.map((_, i) => { const date = new Date(); date.setDate(date.getDate() + i + 1); return date })
  const total = week.reduce((sum, cards) => sum + cards, 0)
  const rows = [undefined, ...parts].map((row) => ({ row, label: row?.[2] ?? 'Tất cả', cards: due[row?.[0] ?? 'all'] }))
  return <>
    <section className="departures">
      <div className="departures-list"><header><h1>Ôn tập</h1><span>Đến hạn hôm nay</span></header>
        {rows.map(({ row, label, cards }, i) => <button key={label} type="button" aria-pressed={part === row} data-level={lesson?.level ?? 'N5'} onClick={() => choose(row)}>
          <i aria-hidden="true">{i || '●'}</i><span>{label}</span><b>{cards} thẻ</b>{part === row ? <Icon name="check" /> : <i />}</button>)}</div>
      <div className="departures-train"><Departure level={lesson?.level ?? 'N5'} />
        {count > 0 || !course ? <Link className="primary" to={'?the=15' + (part ? '&loai=' + part[1] : '')}>{count ? `Ôn ${count} thẻ${part ? ' ' + part[2].toLowerCase() : ''}` : 'Ôn thẻ'}</Link>
          : lesson ? <Link className="primary" to={'?bai=' + lesson.n}>Học tiếp bài {lesson.n}</Link> : <span className="toast">Hôm nay đã hết thẻ</span>}</div>
    </section>
    <p>{due.all === 0 ? 'Hôm nay đã hết thẻ đến hạn.' : <>{due.all > 15 && 'Mỗi lượt tối đa 15 thẻ. '}Chỉ có ít thời gian thì <Link to="?the=5">ôn nhanh 5 thẻ</Link>.</>}
      {lesson && count > 0 && <> Muốn học mới thì sang <Link to={'?bai=' + lesson.n}>từ mới bài {lesson.n}</Link>.</>}</p>
    <div className="review-columns">
      <section><h2>Bảy ngày tới <small>{total ? `${total} thẻ, đông nhất là ${weekday(days[week.indexOf(most)], 'long')}` : 'chưa có thẻ nào đến hạn'}</small></h2>
        <ol className="cars" data-level={lesson?.level ?? 'N5'}>{week.map((cards, i) => <li key={i}><span>{i ? weekday(days[i], 'short') : 'Mai'}</span>
          <div><u style={{ height: cards * 100 / most + '%' }} /><b>{cards}</b></div></li>)}</ol>
        <p>Mỗi toa là một ngày. Học thêm từ mới thì số này tăng lên.</p></section>
      <section><h2>Từ hay quên</h2>
        {weak.length ? <><ul className="word-list word-list-one">{weak.map(({ id, missed }) => { const entry = sources.entries.get(id); return entry &&
          <WordRow key={id} entry={entry} picture={sources.pictures[id]}><small>quên {missed} lần trong 14 ngày</small></WordRow> })}</ul>
          <Link className="button" to={'?muc=' + weak.map(({ id }) => id).join(',')}>Ôn riêng {weak.length} từ này</Link></>
          : <p>Từ nào quên từ hai lần trong 14 ngày sẽ hiện ở đây.</p>}</section>
    </div>
  </>
}
