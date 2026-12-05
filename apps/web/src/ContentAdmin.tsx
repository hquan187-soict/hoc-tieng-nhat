import { useEffect, useState } from 'react'
import { isObject } from '@htn/contracts'
import { validateImport } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'

type Draft = { id: string; approved: boolean; entries: ContentEntry[] }
type Overview = { active: number | null; drafts: Draft[] }

function readOverview(value: unknown): Overview {
  if (!isObject(value) || (value.active !== null && typeof value.active !== 'number') || !Array.isArray(value.drafts)) {
    throw new Error('INVALID_OVERVIEW')
  }
  const drafts: Draft[] = value.drafts.map((draft) => {
    if (!isObject(draft) || typeof draft.id !== 'string' || typeof draft.approved !== 'boolean') throw new Error()
    const { entries, issues, privateSkipped } = validateImport(draft.entries)
    if (issues.length || privateSkipped) throw new Error()
    return { id: draft.id, approved: draft.approved, entries }
  })
  return { active: value.active, drafts }
}

export function ContentAdmin({ owner }: { owner: OwnerSession }) {
  const [overview, setOverview] = useState<Overview>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('Đang tải bản nháp…')

  useEffect(() => {
    let live = true
    accountRequest('admin/content', owner, { action: 'inspect' }).then(readOverview).then((data) => {
      if (live) { setOverview(data); setStatus('') }
    }, () => {
      if (live) setStatus('Chưa xem được bản nháp. Tải lại hoặc xác thực quyền quản trị.')
    })
    return () => { live = false }
  }, [owner])

  async function submit(action: 'approve' | 'publish', draftId: string) {
    setBusy(true)
    setStatus('')
    try {
      await accountRequest('admin/content', owner, { action, draftId })
      setOverview(readOverview(await accountRequest('admin/content', owner, { action: 'inspect' })))
      setStatus(action === 'approve' ? 'Đã duyệt bản nháp.' : 'Đã phát hành bản học liệu.')
    } catch {
      setStatus('Chưa hoàn tất. Tải lại để kiểm tra bản nháp và bản đang phát hành.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel knowledge-detail" aria-labelledby="review-content">
      <h2 id="review-content">Duyệt học liệu</h2>
      {overview && <p>{overview.active === null ? 'Chưa có bản phát hành.' : 'Bản đang phát hành: ' + overview.active}</p>}
      {overview?.drafts.map((draft) => (
        <section key={draft.id} aria-label="Bản nháp học liệu">
          <h3>{draft.approved ? 'Bản nháp đã duyệt' : 'Bản nháp cần duyệt'}</h3>
          <ul>{draft.entries.map((entry) => (
            <li key={entry.id}>
              <strong lang="ja">{entry.text}</strong> · {entry.level}
              <div>{entry.senses.map(({ meaning }) => meaning).join(' · ')}</div>
              <div>{entry.source.attribution} · {entry.source.license}</div>
              <div className="source-reference">{entry.source.url}</div>
            </li>
          ))}</ul>
          <button type="button" className="primary" disabled={busy} onClick={() => void submit(draft.approved ? 'publish' : 'approve', draft.id)}>
            {draft.approved ? 'Phát hành bản đã duyệt' : 'Duyệt bản nháp'}
          </button>
        </section>
      ))}
      {overview?.drafts.length === 0 && <p>Chưa có bản nháp cần xử lý.</p>}
      {status && <p role="status">{status}</p>}
    </section>
  )
}
