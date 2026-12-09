import { useEffect, useRef, useState } from 'react'
import { isObject } from '@htn/contracts'
import { ENTRY_LIMIT, PACK_BYTES, validateImport } from '@htn/content'
import type { ContentEntry } from '@htn/content'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'
import { ContentManifestAdmin } from './ContentManifestAdmin'

type Draft = { id: string; approved: boolean; entries: ContentEntry[] }
type Overview = { active: number | null; drafts: Draft[] }
const previewFields = [['added', 'Thêm'], ['updated', 'Cập nhật'], ['unchanged', 'Giữ nguyên'], ['removed', 'Gỡ khỏi catalog']] as const
type ImportPreview = {
  entries: ContentEntry[]; privateSkipped: number
  counts: Record<(typeof previewFields)[number][0], number>
}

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
  const [importStatus, setImportStatus] = useState('')
  const [preview, setPreview] = useState<ImportPreview>()
  const importInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    accountRequest('admin/content', owner, { action: 'inspect' }).then(readOverview).then((data) => {
      if (live) { setOverview(data); setStatus('') }
    }, () => {
      if (live) setStatus('Chưa xem được bản nháp. Tải lại hoặc xác thực quyền quản trị.')
    })
    return () => { live = false }
  }, [owner])

  function clearPreview() {
    setPreview(undefined)
    if (importInput.current) importInput.current.value = ''
  }

  async function previewFile(file: File) {
    setBusy(true)
    setPreview(undefined)
    setImportStatus('Đang kiểm tra tệp…')
    let checked = false
    try {
      if (file.size > PACK_BYTES) {
        setImportStatus('Tệp vượt quá giới hạn 512 KiB.')
        return
      }
      const text = await file.text()
      let input: unknown
      try { input = JSON.parse(text) } catch {
        setImportStatus('Tệp không phải JSON hợp lệ. Kiểm tra cú pháp rồi chọn lại tệp.')
        return
      }
      if (!Array.isArray(input)) {
        setImportStatus('Tệp JSON cần chứa một danh sách mục học liệu.')
        return
      }
      if (input.length > ENTRY_LIMIT) {
        setImportStatus(`Tệp chứa quá ${ENTRY_LIMIT} mục học liệu.`)
        return
      }
      const { entries, issues, privateSkipped } = validateImport(input)
      if (issues.length) {
        const issue = issues[0]
        setImportStatus(`Dữ liệu học liệu không hợp lệ (${issue.code}${issue.row ? `, mục ${issue.row}` : ''}).`)
        return
      }
      const result = await accountRequest('admin/content', owner, { action: 'preview', entries })
      if (!isObject(result) || !previewFields.every(([key]) => Number.isSafeInteger(result[key]) && Number(result[key]) >= 0)) {
        throw new Error('INVALID_PREVIEW')
      }
      setPreview({ entries, privateSkipped, counts: result as ImportPreview['counts'] })
      checked = true
      setImportStatus('Đã kiểm tra tệp. Xem kết quả trước khi tạo bản nháp.')
    } catch {
      setImportStatus('Chưa kiểm tra được tệp. Kiểm tra định dạng, số mục hoặc kết nối rồi thử lại.')
    } finally {
      if (!checked) clearPreview()
      setBusy(false)
    }
  }

  async function createDraft() {
    if (!preview || busy) return
    setBusy(true)
    setImportStatus('Đang tạo bản nháp…')
    try {
      const result = await accountRequest('admin/content', owner, { action: 'import', entries: preview.entries })
      setOverview(readOverview(await accountRequest('admin/content', owner, { action: 'inspect' })))
      clearPreview()
      setImportStatus(isObject(result) && typeof result.draftId === 'string'
        ? 'Đã tạo bản nháp. Bản nháp đang chờ duyệt.' : 'Catalog đã có đúng nội dung này.')
    } catch {
      setImportStatus('Chưa xác nhận được kết quả nhập. Tải lại để kiểm tra bản nháp trước khi thử lại.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(action: 'approve' | 'publish', draftId: string) {
    setBusy(true)
    setStatus('')
    try {
      await accountRequest('admin/content', owner, { action, draftId })
      setOverview(readOverview(await accountRequest('admin/content', owner, { action: 'inspect' })))
      clearPreview()
      setImportStatus('')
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
      {import.meta.env.DEV && <ContentManifestAdmin owner={owner} />}
      {overview && <p>{overview.active === null ? 'Chưa có bản phát hành.' : 'Bản đang phát hành: ' + overview.active}</p>}
      {overview && <section className="fields" aria-labelledby="import-content">
        <h3 id="import-content">Nhập học liệu JSON</h3>
        <label className="field">Tệp học liệu JSON
          <input ref={importInput} type="file" accept=".json,application/json" disabled={busy} onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            if (file) void previewFile(file)
          }} />
        </label>
        <div role="status">{importStatus}</div>
        {preview && <>
          <p>{preview.entries.length} mục hợp lệ
            {preview.privateSkipped > 0 && ` · Bỏ qua ${preview.privateSkipped} mục riêng tư`}</p>
          <ul aria-label="Thay đổi dự kiến">
            {previewFields.map(([key, label]) => <li key={key}>{label} {preview.counts[key]}</li>)}
          </ul>
          {overview.drafts.length > 0 && <p>Tạo bản nháp mới sẽ thay thế bản nháp khác chưa phát hành.</p>}
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void createDraft()}>Xác nhận tạo bản nháp</button>
            <button type="button" disabled={busy} onClick={() => { clearPreview(); setImportStatus('Đã hủy nhập học liệu.') }}>Hủy nhập</button>
          </div>
        </>}
      </section>}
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
