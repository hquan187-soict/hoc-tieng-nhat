import { Flashcards } from './Flashcards'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { exerciseMode, exercises } from '@htn/content'
import { PRIMARY_RATINGS } from '@htn/fsrs'
import { reviewTimeMs } from '@htn/contracts'
import type { MemoryProjection } from '@htn/fsrs'
import { accountRequest } from './auth'
import { contentLogin, loadPack } from './content'
import type { useAccount } from './use-account'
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

export function MemoryScreen({ account, workspace, online }: { account: Account; workspace: Workspace; online: boolean }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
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
        setStatus(<>Lượt ôn vẫn được giữ trên máy. <Link to="/ca-nhan">Vào Cá nhân</Link> để đăng xuất rồi đăng nhập lại.</>)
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

  if (account.owner && params.has('the')) return <Flashcards key={account.owner.ownerId + workspace.state.level + params.get('the')} account={account} level={workspace.state.level ?? 'N5'} limit={params.get('the') === '5' ? 5 : 15} />
  const latest = memory?.units.flatMap(({ history }) => history)
    .filter((event) => event.applied && !event.pending)
    .sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0))[0]

  return (
    <>
      <h1>Ôn tập</h1>
      {account.owner && <div className="actions"><Link className="primary" to="?the=15">Ôn thẻ</Link><Link to="?the=5">Ôn nhanh · 5 thẻ</Link></div>}
      {!account.owner && <p><Link to="/ca-nhan">Đăng nhập để đồng bộ lịch sử ôn</Link></p>}
      {account.owner && <section className="panel" aria-labelledby="memory-controls">
        <h2 id="memory-controls">Lịch ghi nhớ</h2>
        <div className="actions knowledge-detail">
          <button type="button" disabled={busy || !online} onClick={() => void run(async () => {})}>Đồng bộ lịch sử</button>
          {latest && <button type="button" disabled={busy || !online} onClick={() => void run(() =>
            accountRequest('sync/memory/undo', account.owner, { eventId: latest.eventId }))}>Hoàn tác lượt ôn mới nhất</button>}
        </div>
        <form className="fields knowledge-detail" onSubmit={(event) => {
          event.preventDefault()
          const id = requestedConfig.current?.retention === retention ? requestedConfig.current.id : crypto.randomUUID()
          requestedConfig.current = { retention, id }
          void run(() => accountRequest('sync/memory/config', account.owner, { configId: id, retention: retention / 100 }))
        }}>
          <label className="field">Mục tiêu ghi nhớ (%)
            <input type="number" min="70" max="97" step="1" required value={retention}
              onChange={(event) => setRetention(Number(event.target.value))} />
          </label>
          <button className="primary" disabled={busy || !online}>Lưu mục tiêu</button>
        </form>
        {status && <p role="status">{status}</p>}
      </section>}
      {!memory?.units.length && <p>Chưa có lịch sử ôn.</p>}
      {memory?.units.map((unit) => (
        <article key={unit.memoryUnitId} className="panel knowledge-detail">
          <h2 className="source-reference">{unit.memoryUnitId}</h2>
          {unit.card && <p>Đến hạn {dates.format(unit.card.dueMs)} · {unit.card.reps} lượt đã tính</p>}
          <p>{unit.evidence.incorrect} sai · {unit.evidence.assisted} có gợi ý · {unit.evidence.opportunities} lượt gọi nhớ</p>
          {unit.evidence.confusions.map((pair) => (
            <p key={pair.memoryUnitId} className="source-reference">
              Nhầm với {pair.memoryUnitId} · {pair.count} lần · lần cuối {dates.format(pair.lastAtMs)}
            </p>
          ))}
          {unit.evidence.rehabilitation && <>
            <p>{rehab[unit.evidence.rehabilitation]}</p>
            <div className="actions">
              <button type="button" disabled={!online || !workspace.ready} onClick={() => void practice(unit, false)}>Luyện ngay</button>
              <button type="button" disabled={!online || !workspace.ready} onClick={() => void practice(unit, true)}>Luyện sau</button>
            </div>
            {practiceNotice?.unitId === unit.memoryUnitId && <p role="status">{practiceNotice.message}</p>}
          </>}
          <ul>
            {unit.preview.filter(({ rating }) => PRIMARY_RATINGS.some((value) => rating === value)).map(({ rating, dueMs }) => (
              <li key={rating}>{ratingLabels[rating]} · {dates.format(dueMs)}</li>
            ))}
          </ul>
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
        </article>
      ))}
    </>
  )
}
