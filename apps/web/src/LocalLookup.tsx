import { useEffect, useState } from 'react'
import { searchKey } from '@htn/content'
import type { OwnerSession } from './auth'
import './local-lookup.css'

type Credit = { publisher: string; license: string; url: string; version: string; id: string; sha256: string }
type Sample = {
  id: string; level: string; kind: 'vocabulary' | 'kanji'; text: string; reading: string; meaningVi: string
  readings?: string[]
  source: Credit
  levelSource: Partial<Credit> & { classification: 'internal' | 'community'; readingSource?: string }
  overlay?: { example: string; note: string }
}

export default function LocalLookup({ owner }: { owner: OwnerSession }) {
  const [result, setResult] = useState<{ session: OwnerSession; rows?: Sample[] }>()
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [kind, setKind] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    fetch('/__local/owner90', {
      signal: controller.signal, cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + owner.accessToken },
    }).then(async response => {
      if (!response.ok) throw new Error('Unavailable')
      const rows: Sample[] = await response.json()
      if (!controller.signal.aborted) setResult({ session: owner, rows })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ session: owner })
    })
    return () => controller.abort()
  }, [owner])

  if (result?.session !== owner) return <p role="status">Đang tải mẫu…</p>
  if (!result.rows) return <p role="alert">Không thể xem mẫu. Hãy kiểm tra phiên đăng nhập và mở lại trang.</p>
  const needle = searchKey(query)
  const hits = result.rows.filter(row => (!level || row.level === level) && (!kind || row.kind === kind)
    && searchKey([row.id, row.text, row.reading, ...(row.readings ?? []), row.meaningVi].join(' ')).includes(needle))
  const limit = 90
  const start = page * limit
  return <section className="local-lookup">
    <h1>{result.rows.length > limit ? 'Tra cứu N5–N3' : 'Tra cứu mẫu'}</h1>
    <p>Chỉ xem trên máy · Không lưu tiến độ · Cấp học do cộng đồng hoặc dự án xếp.</p>
    <div className="lookup-filters" onChange={() => setPage(0)}>
      <label>Tìm mẫu<input type="search" autoComplete="off" placeholder="Chữ, âm, nghĩa hoặc mã"
        value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Cấp<select value={level} onChange={event => setLevel(event.target.value)}>
        <option value="">Mọi cấp</option>{['N5', 'N4', 'N3'].map(l => <option key={l}>{l}</option>)}
      </select></label>
      <label>Loại<select value={kind} onChange={event => setKind(event.target.value)}>
        <option value="">Tất cả</option><option value="vocabulary">Từ vựng</option><option value="kanji">Kanji</option>
      </select></label>
    </div>
    <p role="status">{hits.length} / {result.rows.length} mục</p>
    {hits.length > limit && <div className="lookup-pages">
      <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Trang trước</button>
      <span>Trang {page + 1} / {Math.ceil(hits.length / limit)}</span>
      <button type="button" disabled={start + limit >= hits.length} onClick={() => setPage(page + 1)}>Trang sau</button>
    </div>}
    <div className="lookup-results">{hits.slice(start, start + limit).map(row => {
      const source = row.source, label = row.levelSource
      const others = row.readings?.filter(reading => reading !== row.reading)
      return <article className="panel" key={row.id} id={row.id}>
        <small>{row.level} · {row.kind === 'kanji' ? 'Kanji' : 'Từ vựng'} · {label.classification === 'internal' ? 'Nội bộ' : 'Cộng đồng'}</small>
        <h2 lang="ja">{row.text} <span>{row.reading}</span></h2>
        <p>{row.meaningVi}</p>
        {!!others?.length && <details><summary>Âm khác trong nguồn</summary><bdi lang="ja">{others.join('、')}</bdi></details>}
        {row.overlay && <aside><bdi lang="ja">{row.overlay.example}</bdi><br />{row.overlay.note}</aside>}
        <details><summary>{source.publisher} · {source.license}</summary>
          <p>{row.id} · {source.version} · {source.url}</p>
          <p>Nguồn cấp · {label.publisher ?? 'Dự án'} · {label.version} {label.license} {label.url}</p>
          {label.readingSource === 'jmdict' && <p>Âm đối chiếu từ JMdict</p>}
          <details><summary>Dữ liệu nguồn gốc trước biên tập</summary>
            <pre>{JSON.stringify({ source, levelSource: label }, null, 2)}</pre>
          </details>
        </details>
      </article>
    })}</div>
  </section>
}
