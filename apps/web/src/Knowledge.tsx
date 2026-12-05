import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { findContent, verifyPack } from '@htn/content'
import type { ContentEntry, VerifiedContent } from '@htn/content'
import { apiOrigin } from './auth'
import { Japanese } from './Japanese'

const kindLabels = { vocabulary: 'Từ vựng', kanji: 'Kanji', grammar: 'Ngữ pháp' }

function KnowledgeCard({ entry, entries }: { entry: ContentEntry; entries: ContentEntry[] }) {
  return (
    <>
      <Link to="/kham-pha">Về Khám phá</Link>
      <h1><Japanese furigana={false} segments={[{ text: entry.text }]} /></h1>
      <section className="panel" aria-labelledby="meaning">
        <p>{kindLabels[entry.kind]} · {entry.level}</p>
        {entry.readings.length > 0 && <p lang="ja">{entry.readings.join('、')}</p>}
        {entry.romaji.length > 0 && <p>{entry.romaji.join(', ')}</p>}
        <h2 id="meaning">Nghĩa</h2>
        <ul>{entry.senses.map((sense) => <li key={sense.id}>{sense.meaning}</li>)}</ul>
        {entry.formation && <p>{entry.formation}</p>}
      </section>
      {entry.relatedIds.length > 0 && (
        <section className="panel knowledge-detail" aria-labelledby="related">
          <h2 id="related">Liên quan</h2>
          <ul>{entries.filter(({ id }) => entry.relatedIds.includes(id)).map((related) => (
            <li key={related.id}><Link lang="ja" to={'/kham-pha/' + related.id}>{related.text}</Link></li>
          ))}</ul>
        </section>
      )}
      <section className="panel knowledge-detail" aria-labelledby="source">
        <h2 id="source">Nguồn đã rà soát</h2>
        <p>{entry.source.attribution} · {entry.source.license}</p>
        <p className="source-reference">{entry.source.url}</p>
      </section>
    </>
  )
}

export function Knowledge() {
  const { '*': selected } = useParams()
  const [release, setRelease] = useState<VerifiedContent>()
  const [query, setQuery] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [status, setStatus] = useState('Đang tải học liệu…')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(new URL('/api/v1/content', apiOrigin()), {
          cache: 'no-store', redirect: 'error', signal: controller.signal,
        })
        if (!response.ok) throw new Error()
        const data: unknown = await response.json()
        const verified = data === null ? null : await verifyPack(data)
        if (controller.signal.aborted) return
        if (verified) setRelease((prior) => prior && prior.generation > verified.generation ? prior : verified)
        setStatus(verified ? '' : 'Chưa có bản học liệu được phát hành.')
      } catch {
        if (!controller.signal.aborted) setStatus('Chưa tải được học liệu mới. Thử lại khi có kết nối.')
      }
    }
    setStatus('Đang tải học liệu…')
    void load()
    return () => controller.abort()
  }, [refresh])

  const matches = release ? findContent(release.pack.entries, query) : []
  const entry = release?.pack.entries.find(({ id }) => id === selected)
  if (entry && release) return <KnowledgeCard entry={entry} entries={release.pack.entries} />
  return (
    <>
      <h1>Khám phá</h1>
      <div className="knowledge-tools">
        <label className="field">Tìm học liệu
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="Nhập kana, romaji hoặc tiếng Việt" maxLength={120} />
        </label>
        <button type="button" onClick={() => setRefresh((generation) => generation + 1)}>Tải lại học liệu</button>
      </div>
      {status && <p role="status">{status}</p>}
      {selected && release && <p>Mục này không có trong bản phát hành hiện tại.</p>}
      {release && <p role="status">Bản {release.pack.version} · {matches.length} kết quả</p>}
      <ul className="knowledge-list">
        {matches.map((item) => (
          <li key={item.id}>
            <Link className="knowledge-link" to={'/kham-pha/' + item.id}>
              <span lang="ja">{item.text}</span>
              <span>{item.senses[0].meaning}</span>
              <span>{kindLabels[item.kind]} · {item.level}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
