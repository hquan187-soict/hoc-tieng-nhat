import type { OwnerSession } from './auth'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { findContent } from '@htn/content'
import type { ContentEntry, ContentPack } from '@htn/content'
import { contentLogin, loadPack } from './content'
import { download } from './download'
import { Japanese } from './Japanese'
import type { EntryMark, Workspace } from './workspace'

const labels = { vocabulary: 'Từ vựng', kanji: 'Kanji', grammar: 'Ngữ pháp' }

function ContentFields({ entry }: { entry: ContentEntry }) {
  return <>
    <p>{labels[entry.kind]} · {entry.level}</p>
    {entry.readings.length > 0 && <p lang="ja">{entry.readings.join('、')}</p>}
    {entry.romaji.length > 0 && <p>{entry.romaji.join(', ')}</p>}
    <ul>{entry.senses.map((sense) => <li key={sense.id}>{sense.meaning}</li>)}</ul>
    {entry.formation && <p>{entry.formation}</p>}
  </>
}

function KnowledgeCard({ entry, entries, version }: { entry: ContentEntry; entries: ContentEntry[]; version: number }) {
  const [share, setShare] = useState('')
  const path = '/kham-pha/' + entry.id
  const report = new URLSearchParams({ muc: entry.id, ban: String(version) })
  return <>
    <Link to="/kham-pha">Về Tra cứu</Link>
    <h1><Japanese furigana={false} segments={[{ text: entry.text }]} /></h1>
    <section className="panel" aria-label="Nghĩa và cách đọc"><ContentFields entry={entry} /></section>
    <div className="actions">
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(new URL(path, window.location.origin).href); setShare('Đã chép liên kết.') }
        catch { setShare('Chưa chép được. Bạn có thể sao chép địa chỉ trên thanh trình duyệt.') }
      }}>Chép liên kết</button>
      <Link to={'/lien-he?' + report}>Báo lỗi học liệu</Link>
      {share && <p role="status">{share}</p>}
    </div>
    {entry.relatedIds.length > 0 && <section className="panel knowledge-detail" aria-labelledby="related">
      <h2 id="related">Liên quan</h2>
      <ul>{entries.filter(({ id }) => entry.relatedIds.includes(id)).map((related) => (
        <li key={related.id}><Link lang="ja" to={'/kham-pha/' + related.id}>{related.text}</Link></li>
      ))}</ul>
    </section>}
    <section className="panel knowledge-detail" aria-labelledby="source">
      <h2 id="source">Nguồn đã rà soát</h2>
      <p>{entry.source.attribution} · {entry.source.license}</p>
      <p className="source-reference">{entry.source.url}</p>
    </section>
  </>
}

export function Explorer({ workspace, online, owner }: { owner: OwnerSession | undefined; workspace: Workspace; online: boolean }) {
  const { '*': selected } = useParams()
  const [pack, setPack] = useState<ContentPack>()
  const [status, setStatus] = useState('Đang tải học liệu…')
  const [announce, setAnnounce] = useState('')
  const [attempt, retry] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [limit, show] = useState(60)
  const [selection, setSelection] = useState<string[]>([])
  const [comparison, setComparison] = useState<ContentEntry[]>([])
  const [tag, setTag] = useState('')
  const [deck, setDeck] = useState('')
  const { state, apply } = workspace
  const { filter, marks } = state

  useEffect(() => {
    if (!online) return
    if (!owner) { setStatus(contentLogin); return }
    let current = true
    setStatus('Đang tải học liệu…')
    loadPack(owner).then((value) => {
      if (!current) return
      setPack(value)
      setStatus(value ? '' : 'Chưa có bản học liệu được phát hành.')
    }, () => { if (current) setStatus('Chưa tải được học liệu. Thử lại khi có kết nối.') })
    return () => { current = false }
  }, [attempt, online, owner])

  const visible = pack && online ? findContent(pack.entries, filter.query)
    .filter((entry) => (!filter.kind || entry.kind === filter.kind) && (!filter.level || entry.level === filter.level)) : []
  const chosen = visible.filter((entry) => selection.includes(entry.id))
  const chosenIds = chosen.map((entry) => entry.id)
  const comparable = chosen.length >= 2 && chosen.length <= 3 && chosen[0].kind !== 'vocabulary' &&
    chosen.every((entry) => entry.kind === chosen[0].kind)
  const entry = online && pack?.entries.find(({ id }) => id === selected)

  function setFilter(part: Partial<typeof filter>) {
    show(60)
    setSelection([])
    setComparison([])
    apply((prior) => ({ ...prior, filter: { ...prior.filter, ...part } }))
  }

  async function mark(change: (value: EntryMark) => EntryMark) {
    if (!chosenIds.length) return
    try {
      await workspace.update((previous) => ({
        ...previous,
        marks: { ...previous.marks, ...Object.fromEntries(chosenIds.map((id) => [id, change(previous.marks[id] ?? {})])) },
      }))
      setAnnounce(`Đã cập nhật ${chosenIds.length} mục.`)
    } catch { setAnnounce('Chưa lưu được thay đổi.') }
  }

  function exportFile(kind: 'vocabulary' | 'grammar' | 'note') {
    try {
      if (kind === 'note') {
        if (!state.note.trim()) throw new Error()
        download('ghi-chu-hoc.md', state.note, 'text/markdown;charset=utf-8')
        setAnnounce('Đã chuẩn bị ghi chú để tải.')
        return
      }
      const entries = visible.filter((item) => item.kind === kind && item.visibility === 'public' && item.source.license)
      if (!pack || !entries.length) throw new Error()
      const items = entries.map(({ id, text, readings, senses, formation, source }) => ({
        id, text, readings, meanings: senses.map((sense) => sense.meaning), formation, source,
      }))
      download(kind === 'grammar' ? 'bang-ngu-phap.json' : 'bo-tu.json',
        JSON.stringify({ version: pack.version, items }, null, 2) + '\n', 'application/json;charset=utf-8')
      setAnnounce(`Đã chuẩn bị ${items.length} mục để tải.`)
    } catch { setAnnounce('Chưa xuất được. Kiểm tra dữ liệu và bộ lọc.') }
  }

  if (entry && pack) return <KnowledgeCard key={entry.id} entry={entry} entries={pack.entries} version={pack.version} />
  return <>
    <h1>Tra cứu</h1>
    <section className="panel" aria-label="Bộ lọc học liệu">
      <div className="explorer-filters">
        <label className="field">Tìm học liệu
          <input type="search" defaultValue={filter.query} key={workspace.ready ? 'ready' : 'loading'}
            onChange={(event) => setFilter({ query: event.target.value })} disabled={!workspace.ready || !online}
            placeholder="Kana, romaji hoặc tiếng Việt" maxLength={120} />
        </label>
      </div>
      <div className="filters">
        {([['kind', 'Loại học liệu', [['', 'Tất cả'], ...Object.entries(labels)]], ['level', 'Cấp độ', [['', 'Mọi cấp'], ...['N5', 'N4', 'N3'].map((item) => [item, item])]]] as const)
          .map(([field, name, options]) => <div key={field} className="seg" role="group" aria-label={name}>{options.map(([value, label]) =>
            <button key={value} type="button" aria-pressed={filter[field] === value} disabled={!workspace.ready || !online}
              onClick={() => setFilter({ [field]: value })}>{label}</button>)}</div>)}
      </div>
      {online && status && <div className="actions"><p role="status">{status}</p>
        {status.startsWith('Chưa tải') && <button type="button" onClick={() => retry(attempt + 1)}>Thử lại</button>}</div>}
      {selected && online && pack && <p>Mục này không có trong bản phát hành hiện tại.</p>}
      {online && pack && <p role="status">{visible.length} kết quả</p>}
      {online && visible.length > 0 && <div className="actions">
        <button type="button" aria-pressed={choosing} onClick={() => { setChoosing(!choosing); setSelection([]) }}>{choosing ? 'Thôi chọn' : 'Chọn nhiều mục'}</button>
        {choosing && <label className="check"><input type="checkbox" checked={chosen.length === visible.length}
          onChange={(event) => setSelection(event.target.checked ? visible.map((item) => item.id) : [])} />
          Chọn tất cả kết quả lọc</label>}
        {chosen.length > 0 && <span>{chosen.length} mục đã chọn</span>}
        {state.reviewItems.length > 0 && <Link to="/hoc?da-chon=1">Ôn mục đã chọn</Link>}
      </div>}
    </section>
    {chosen.length > 0 && <section className="panel knowledge-detail" aria-label="Thao tác trên kết quả đã chọn">
      <div className="actions">
        <button onClick={() => void mark((value) => ({ ...value, known: true }))}>Đánh dấu đã biết</button>
        <button onClick={() => void mark((value) => ({ ...value, known: false }))}>Bỏ dấu đã biết</button>
        <button disabled={!comparable} onClick={() => setComparison(chosen)}>So sánh</button>
        <button type="button" onClick={() => {
          if (!pack?.entries.some((item) => chosenIds.includes(item.id) && item.questions?.length)) {
            setAnnounce('Các mục đã chọn chưa có câu để ôn.'); return
          }
          void workspace.update((prior) => ({ ...prior, reviewItems: chosenIds })).then(() => {
            setAnnounce('Đã chọn nhóm câu để ôn.')
          }, () => setAnnounce('Chưa lưu được nhóm câu.'))
        }}>Chọn để ôn</button>
      </div>
      <form className="explorer-filters knowledge-detail" onSubmit={(event) => { event.preventDefault(); void mark((value) => ({
        ...value, tags: [...new Set([...(value.tags ?? []), tag.trim()].filter(Boolean))],
        deck: deck.trim() || value.deck,
      })) }}>
        <label className="field">Nhãn <input value={tag} maxLength={40} onChange={(event) => setTag(event.target.value)} /></label>
        <label className="field">Bộ từ cá nhân <input value={deck} maxLength={40} onChange={(event) => setDeck(event.target.value)} /></label>
        <button disabled={!tag.trim() && !deck.trim()}>Gán nhãn hoặc bộ từ</button>
      </form>
    </section>}
    {online && comparison.length > 0 && <section className="panel knowledge-detail" aria-labelledby="comparison-title">
      <header className="panel-heading"><h2 id="comparison-title">So sánh {labels[comparison[0].kind]}</h2>
        <button onClick={() => setComparison([])}>Đóng so sánh</button></header>
      <label className="inline-field desktop-width">Độ rộng vùng chính
        <input type="range" min={40} max={70} step={2} value={state.width} onChange={(event) => {
          const width = Number(event.target.value)
          apply((prior) => ({ ...prior, width }))
        }} />
      </label>
      <div className="compare-cols" style={{ gridTemplateColumns: `minmax(0, ${state.width}fr) repeat(${comparison.length - 1}, minmax(0, ${(100 - state.width) / (comparison.length - 1)}fr))` }}>
        {comparison.map((item) => <article key={item.id}><h3 lang="ja">{item.text}</h3><ContentFields entry={item} /></article>)}
      </div>
    </section>}
    <ul className="explorer-grid">
      {visible.slice(0, limit).map((item) => <li className="panel" key={item.id}>
        {choosing && <label className="check"><input type="checkbox" checked={selection.includes(item.id)} onChange={(event) =>
          setSelection(event.target.checked ? [...selection, item.id] : selection.filter((id) => id !== item.id))} />
          Chọn <bdi lang="ja">{item.text}</bdi></label>}
        <Link to={'/kham-pha/' + item.id}><strong lang="ja">{item.text}</strong></Link>
        {item.readings.some((reading) => reading !== item.text) && <p lang="ja">{item.readings.slice(0, 3).join('、')}</p>}
        <p>{item.senses[0].meaning}</p>
        <p>{labels[item.kind]} · {item.level}</p>
        {marks[item.id]?.known && <p>Đã biết</p>}
        {marks[item.id]?.tags?.length ? <p>Nhãn {marks[item.id].tags!.join(', ')}</p> : null}
        {marks[item.id]?.deck && <p>Bộ từ {marks[item.id].deck}</p>}
      </li>)}
    </ul>
    {visible.length > limit && <button onClick={() => show(limit + 60)}>Xem thêm</button>}
    {online && <section className="panel knowledge-detail" aria-labelledby="download-title">
      <h2 id="download-title">Xuất dữ liệu</h2>
      <div className="actions">
        <button onClick={() => exportFile('vocabulary')}>Xuất bộ từ đã lọc</button>
        <button onClick={() => exportFile('grammar')}>Xuất bảng ngữ pháp đã lọc</button>
        <button onClick={() => exportFile('note')}>Xuất ghi chú của tôi</button>
      </div>
    </section>}
    {announce && <p role="status">{announce}</p>}
  </>
}
