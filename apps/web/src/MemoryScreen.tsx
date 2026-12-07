import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { PRIMARY_RATINGS } from '@htn/fsrs'
import { reviewTimeMs } from '@htn/contracts'
import type { MemoryProjection } from '@htn/fsrs'
import { accountRequest } from './auth'
import type { useAccount } from './use-account'

type Account = ReturnType<typeof useAccount>
const ratingLabels = ['','Học lại','Khó','Tốt','Dễ']
const dates = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
const rehab = {
  compare: 'So sánh hai mục đã nhầm.',
  unaided_recall: 'Thử nhớ lại trước khi mở gợi ý.',
  recall_practice: 'Ôn lại bằng một câu khác.',
}

export function MemoryScreen({ account, online }: { account: Account; online: boolean }) {
  const [memory, setMemory] = useState<MemoryProjection>()
  const [retention, setRetention] = useState(90)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<ReactNode>('')
  const requestedConfig = useRef<{ retention: number; id: string } | undefined>(undefined)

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
    return () => { active = false }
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

  const latest = memory?.units.flatMap(({ history }) => history)
    .filter((event) => event.applied && !event.pending)
    .sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || (a.eventId < b.eventId ? 1 : a.eventId > b.eventId ? -1 : 0))[0]

  return (
    <>
      <h1>Ôn tập</h1>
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
          {unit.evidence.rehabilitation && <p>{rehab[unit.evidence.rehabilitation]}</p>}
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
