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
  const [revisionId, setRevisionId] = useState('')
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

  async function invalidate() {
    setBusy(true)
    try {
      await accountRequest('sync/memory/invalidate-question', owner, { revisionId })
      setStatus('Đã vô hiệu phiên bản câu hỏi và các lượt liên quan.')
      setRevisionId('')
    } catch {
      setStatus('Chưa vô hiệu được câu hỏi. Kiểm tra mã phiên bản và quyền quản trị.')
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
              {entry.questions?.map((question) => (
                <details key={question.id}>
                  <summary>{question.prompt}</summary>
                  <p>{question.id} · {question.kind}</p>
                  <p>Đáp án {question.answers.join(' / ')}</p>
                  {question.choices && <p>Lựa chọn {question.choices.join(' / ')}</p>}
                  {question.audio && <p>Nội dung đọc <bdi lang="ja">{question.audio}</bdi></p>}
                  <p>{question.explanation}</p>
                  <ul>{question.hints.map((hint, level) => <li key={level}>{hint}</li>)}</ul>
                </details>
              ))}
            </li>
          ))}</ul>
          <button type="button" className="primary" disabled={busy} onClick={() => void submit(draft.approved ? 'publish' : 'approve', draft.id)}>
            {draft.approved ? 'Phát hành bản đã duyệt' : 'Duyệt bản nháp'}
          </button>
        </section>
      ))}
      {overview?.drafts.length === 0 && <p>Chưa có bản nháp cần xử lý.</p>}
      {overview?.active != null && <form className="fields knowledge-detail" onSubmit={(event) => {
        event.preventDefault()
        void invalidate()
      }}>
        <h3>Sửa câu hỏi lỗi</h3>
        <label className="field">Mã phiên bản câu hỏi
          <input required maxLength={86} pattern="p06-[1-9][0-9]*-[a-z0-9][a-z0-9\-]{0,63}" value={revisionId}
            onChange={(event) => setRevisionId(event.target.value)} />
        </label>
        <button disabled={busy}>Vô hiệu câu hỏi và các lượt liên quan</button>
      </form>}
      {status && <p role="status">{status}</p>}
    </section>
  )
}
