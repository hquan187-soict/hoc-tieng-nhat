import { Cat } from './art'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { download } from './download'
import { packageJob } from './package-job'
import { addPackage, correctRecall, deckCards, deckMemory, deckReview, newDeck, recallText } from './personal-deck'
import type { Deck, DeckImage, FieldPart, PackageContent } from './personal-deck'
import { logAttempt } from './evaluation'
import type { SessionIdentity } from './evaluation'
import { useStudyTime } from './workspace'
import type { Workspace } from './workspace'

const noDecks: Deck[] = []
const formatDate = (at: number) => new Date(at).toLocaleString('vi')
export const personalDecks = (workspace: Workspace) => workspace.state.decks ?? noDecks
const cardCount = (content: PackageContent) => content.notes.reduce((sum, note) => sum + (note.reversed ? 2 : 1), 0)

function CardImage({ image }: { image?: DeckImage }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!image) return
    const source = URL.createObjectURL(image.blob)
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [image])
  return url ? <img src={url} alt={image?.name ?? ''} /> : null
}

function CardField({ parts, media }: { parts: FieldPart[]; media: DeckImage[] }) {
  let bold = 0
  return <div className="deck-field">{parts.map((part, index) => {
    switch (part.type) {
      case 'text': return bold ? <strong key={index}>{part.value}</strong> : part.value
      case 'image': return <CardImage key={index} image={media.find(({ id }) => part.value === id)} />
      case 'break': return <br key={index} />
      case 'bold': bold++; return null
      case 'end-bold': bold--; return null
    }
  })}</div>
}

function CardReview({ deck, card, workspace, next, session }: {
  session: SessionIdentity; deck: Deck; card: ReturnType<typeof deckCards>[number]; workspace: Workspace; next: () => void
}) {
  const [value, setValue] = useState('')
  const [eventId] = useState(() => crypto.randomUUID())
  const [opened] = useState(Date.now)
  const [saved, setSaved] = useState<'independent' | 'incorrect' | 'assisted'>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const writing = useRef(false)
  const composing = useRef(false)
  const expected = recallText(card.back)
  useStudyTime(saved ? undefined : session, workspace.apply)

  async function record(revealed: boolean) {
    if (composing.current || writing.current || saved || (!revealed && (!expected || !value.trim()))) return
    writing.current = true
    setBusy(true)
    const at = Date.now()
    const correct = correctRecall(value, expected)
    const event = deckReview(card.id, correct, revealed, at, at - opened, eventId)
    try {
      await workspace.update((state) => ({
        ...state, evaluation: logAttempt(state.evaluation, session, event, 'recall'), decks: state.decks?.map((item) => item.id === deck.id && !item.reviews.some(({ eventId }) => eventId === event.eventId)
          ? { ...item, reviews: [...item.reviews, event] } : item),
      }))
      setSaved(revealed ? 'assisted' : correct ? 'independent' : 'incorrect')
      setMessage('')
    } catch { setMessage('Chưa lưu được lượt. Thử lại trước khi xem đáp án.') }
    finally { writing.current = false; setBusy(false) }
  }

  return <section className="panel" aria-label="Ôn thẻ cá nhân">
    <h2>Ôn thẻ</h2>
    <CardField parts={card.front} media={deck.media} />
    {saved ? <>
      <p role="status">{saved === 'independent' ? 'Nhớ đúng độc lập.' : saved === 'incorrect'
        ? 'Chưa nhớ đúng. FSRS đã ghi nhận lượt thử.' : 'Đã xem đáp án. Lượt được hỗ trợ không đổi lịch FSRS.'}</p>
      <CardField parts={card.back} media={deck.media} />
      <button onClick={next}>Thẻ tiếp theo</button>
    </> : <form className="fields" onSubmit={(event) => { event.preventDefault(); void record(false) }}>
      {expected && <label className="field">Tự nhập câu trả lời <input value={value} maxLength={16_000}
        onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
        onChange={(event) => setValue(event.target.value)} /></label>}
      <div className="actions">
        {expected && <button className="primary" disabled={busy || !value.trim()}>Kiểm tra câu trả lời</button>}
        <button type="button" disabled={busy} onClick={() => void record(true)}>Xem đáp án</button>
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>
}

export function DeckScreen({ workspace }: { workspace: Workspace }) {
  const decks = personalDecks(workspace)
  const [id, select] = useState('')
  const [name, setName] = useState('')
  const [file, setFile] = useState<File>()
  const [rights, setRights] = useState(false)
  const [exportRights, setExportRights] = useState(false)
  const [preview, setPreview] = useState<PackageContent>()
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const [session, setSession] = useState<SessionIdentity>()
  const active = Boolean(session)
  const [turn, setTurn] = useState(0)
  const [queue, setQueue] = useState<string[]>([])
  const [projection, setProjection] = useState<Awaited<ReturnType<typeof deckMemory>>>()
  const locked = useRef(false)
  const deck = decks.find((item) => item.id === id) ?? decks[0]
  const cards = deck ? deckCards(deck) : []
  const card = cards.find((item) => item.id === queue[turn])

  useEffect(() => {
    let current = true
    if (deck) void deckMemory(deck).then((value) => { if (current) setProjection(value) },
      () => { if (current) setMessage('Không đọc được lịch bộ thẻ.') })
    else setProjection(undefined)
    return () => { current = false }
  }, [deck])

  function run(action: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setWorking(true)
    setMessage('')
    void action().catch((error: unknown) => setMessage(error instanceof Error ? error.message : 'Chưa lưu được bộ thẻ.'))
      .finally(() => { locked.current = false; setWorking(false) })
  }

  function choose(value: string) {
    select(value)
    setPreview(undefined)
    setFile(undefined)
    setRights(false)
    setExportRights(false)
    setSession(undefined)
    setProjection(undefined)
  }

  return <>
    <h1>Bộ thẻ cá nhân</h1>
    <p><Link to="/ghi-chu">Tạo thẻ từ ghi chú</Link></p>
    <div className="study-columns shelf-and-page">
      <section className="panel">
        <h2>Bộ thẻ</h2>
        <form className="fields" onSubmit={(event) => {
          event.preventDefault()
          if (!workspace.ready || !name.trim()) return
          const added = newDeck(name.trim())
          run(async () => {
            await workspace.update((state) => ({ ...state, decks: [...(state.decks ?? []), added] }))
            choose(added.id)
            setName('')
          })
        }}>
          <label className="field">Tên bộ mới<input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} /></label>
          <button disabled={working || !workspace.ready}>Tạo bộ</button>
        </form>
        {!deck && <div className="empty"><Cat /><p>Chưa có bộ nào. Đặt tên rồi tạo bộ đầu tiên.</p></div>}
        {deck && <label className="field">Bộ đang mở
          <select value={deck.id} disabled={working} onChange={(event) => choose(event.target.value)}>
            {decks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
        {deck && <>
          <p>{deck.notes.length} ghi mục · {cards.length} thẻ · {deck.media.length} ảnh</p>
          <p>{deck.reviews.filter(({ outcome }) => outcome === 'correct_assisted').length} lượt được hỗ trợ</p>
          <div className="actions">
            <button disabled={!cards.length || !projection || active} onClick={() => {
              const due = new Map(projection?.units.map((unit) => [unit.memoryUnitId, unit.card?.dueMs ?? 0]))
              setQueue([...cards].sort((a, b) => (due.get(a.id) ?? 0) - (due.get(b.id) ?? 0)).map((item) => item.id))
              setTurn(0)
              setSession({ id: crypto.randomUUID(), title: deck.name, kind: 'deck' })
            }}>Ôn bộ này</button>
            {active && <button onClick={() => setSession(undefined)}>Kết thúc ôn</button>}
            <button disabled={working || !cards.length} onClick={() => run(async () => {
              const result = await packageJob({ deck })
              if ('package' in result) download('bo-the-ca-nhan.apkg', result.package, 'application/zip')
            })}>Xuất APKG</button>
          </div>
          <details><summary>Danh sách thẻ và lịch ôn</summary>
            {cards.map((item) => {
              const memory = projection?.units.find((entry) => entry.memoryUnitId === item.id)?.card
              return <details key={item.id} className="note-preview">
                <summary>{recallText(item.front) || 'Thẻ ảnh'} · {memory ? 'Đến hạn ' + formatDate(memory.dueMs) : 'Thẻ mới'}</summary>
                <CardField parts={item.front} media={deck.media} />
                <CardField parts={item.back} media={deck.media} />
              </details>
            })}
          </details>
        </>}
      </section>
      {deck && (session && card ? <CardReview key={card.id} session={session} deck={deck} card={card} workspace={workspace} next={() => {
        if (turn + 1 === queue.length) { setSession(undefined); setMessage('Đã xem hết bộ thẻ.') }
        else setTurn(turn + 1)
      }} /> : <section className="panel">
        <h2>Nhập APKG</h2>
        <p>Legacy 2, Basic và Basic reversed. Chỉ nhập nội dung thẻ và PNG, tối đa 16 MiB.</p>
        <div className="fields">
          <label className="field">Tệp APKG<input key={deck.id} type="file" accept=".apkg" disabled={working} onChange={(event) => {
            setFile(event.target.files?.[0]); setPreview(undefined)
          }} /></label>
          <label><input type="checkbox" checked={rights} disabled={working} onChange={(event) => {
            setRights(event.target.checked); setPreview(undefined)
          }} /> Tôi có quyền dùng nội dung và ảnh trong gói này</label>
          <label><input type="checkbox" checked={exportRights} disabled={working} onChange={(event) => {
            setExportRights(event.target.checked); setPreview(undefined)
          }} /> Tôi có quyền đưa ảnh này vào gói xuất</label>
          <button disabled={working || !file || !rights} onClick={() => run(async () => {
            if (!file || !rights || !/\.apkg$/i.test(file.name)) throw new Error('Chọn tệp .apkg và xác nhận quyền sử dụng.')
            const result = await packageJob({ file, mayExport: exportRights })
            if ('content' in result) setPreview(result.content)
          })}>Xem trước APKG</button>
          {preview && <>
            <p>{preview.notes.length} ghi mục · {cardCount(preview)} thẻ · {preview.media.length} ảnh</p>
            <div aria-label="Nội dung xem trước">
              {preview.notes.slice(0, 5).map((note) => <div key={note.guid} className="note-preview">
                <CardField parts={note.front} media={preview.media} />
                <CardField parts={note.back} media={preview.media} />
              </div>)}
            </div>
            <div className="actions">
              <button className="primary" disabled={working} onClick={() => run(async () => {
                let result: ReturnType<typeof addPackage> | undefined
                await workspace.update((state) => ({ ...state, decks: state.decks?.map((item) => {
                  if (item.id !== deck.id) return item
                  result = addPackage(item, preview)
                  return result.deck
                }) }))
                if (!result) throw new Error('Không tìm thấy bộ đích.')
                setMessage('Đã nhập ' + result.added + ' ghi mục mới.' + (result.conflicts.length
                  ? ' Giữ nội dung cũ cho ' + result.conflicts.length + ' GUID xung đột.' : ''))
                setPreview(undefined)
              })}>Xác nhận nhập</button>
              <button disabled={working} onClick={() => setPreview(undefined)}>Hủy nhập</button>
            </div>
          </>}
        </div>
      </section>)}
    </div>
    <p role="status">{working ? 'Đang xử lý…' : message}</p>
  </>
}
