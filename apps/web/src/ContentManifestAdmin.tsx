import { checkFixtureBinding } from './fixtureBinding'
import { useState } from 'react'
import { isObject } from '@htn/contracts'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'

type Bundle = { manifest: Record<string, unknown>; blobs: Record<string, unknown>[] }
type Candidate = { manifest: Bundle['manifest']; draftId: string; count: string; phase: 'preview' | 'draft' | 'approved' }

export function ContentManifestAdmin({ owner }: { owner: OwnerSession }) {
  const [bundle, setBundle] = useState<Bundle>()
  const [candidate, setCandidate] = useState<Candidate>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const request = (body: Record<string, unknown>) => accountRequest('admin/content-v2', owner, body)

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setStatus('')
    try { await action() }
    catch { setStatus('Chưa hoàn tất thao tác phát hành. Kiểm tra tệp, quyền admin và bản đang dùng.') }
    finally { setBusy(false) }
  }

  async function select(file: File) {
    setBundle(undefined)
    setCandidate(undefined)
    if (file.size > 48 * 1024 * 1024) throw new Error('Tệp quá lớn')
    const value: unknown = JSON.parse(await file.text())
    if (!isObject(value) || !isObject(value.manifest) || value.manifest.schemaVersion !== 2 ||
        (value.manifest.fixture !== false && !(import.meta.env.DEV && value.manifest.fixture === true)) ||
        !Array.isArray(value.blobs) || value.blobs.length > 64 + 180 || !value.blobs.every((blob) =>
          isObject(blob) && (blob.action === 'stage-pack' || blob.action === 'stage-audio'))) throw new Error('Tệp không hợp lệ')
    if (value.manifest.fixture) checkFixtureBinding(value.manifest, value.blobs.flatMap(blob =>
      blob.action === 'stage-pack' ? JSON.parse(blob.body).entries : []))
    setBundle({ manifest: value.manifest, blobs: value.blobs })
  }

  async function preview() {
    if (!bundle) return
    setCandidate(undefined)
    for (const blob of bundle.blobs) await request(blob)
    const result = await request({ action: 'preview', manifest: bundle.manifest })
    if (!isObject(result) || typeof result.draftId !== 'string') throw new Error('Thiếu mã bản nháp')
    setCandidate({ manifest: bundle.manifest, draftId: result.draftId, phase: 'preview',
      count: `${result.entries} mục · ${result.packs} pack · ${result.sets} đề` })
    setStatus('Đã kiểm manifest. Chưa tạo bản nháp.')
  }

  async function advance() {
    if (!candidate) return
    const { phase, manifest, draftId } = candidate
    if (phase === 'preview') {
      await request({ action: 'import', manifest, draftId })
      setCandidate({ ...candidate, phase: 'draft' })
      setStatus('Đã tạo bản nháp v2.')
    } else if (phase === 'draft') {
      await request({ action: 'approve', draftId })
      setCandidate({ ...candidate, phase: 'approved' })
      setStatus('Đã duyệt bản nháp v2.')
    } else {
      await request({ action: 'publish', draftId })
      setCandidate(undefined)
      setStatus('Đã kích hoạt bản v2.')
    }
  }

  return <details className="fields">
    <summary>Phát hành học liệu v2</summary>
    <label className="field">Tệp phát hành JSON
      <input type="file" accept=".json,application/json" disabled={busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        if (file) void run(() => select(file))
      }} />
    </label>
    <button type="button" disabled={!bundle || busy} onClick={() => void run(preview)}>Nạp học liệu và kiểm manifest</button>
    {candidate && <>
      <p>{candidate.count} · Mã duyệt <code>{candidate.draftId}</code></p>
      <details><summary>Xem manifest và đề</summary><pre>{JSON.stringify(candidate.manifest, null, 2)}</pre></details>
      <button type="button" disabled={busy} onClick={() => void run(advance)}>{
        { preview: 'Tạo bản nháp v2', draft: 'Duyệt bản nháp v2', approved: 'Kích hoạt bản v2' }[candidate.phase]
      }</button>
    </>}
    <button type="button" disabled={busy} onClick={() => void run(async () => {
      const current = await request({ action: 'inspect' })
      if (!isObject(current) || typeof current.previous !== 'number') { setStatus('Chưa có bản phát hành trước.'); return }
      await request({ action: 'rollback', generation: current.generation })
      setCandidate(undefined)
      setStatus(`Đã quay lại bản phát hành ${current.previous}.`)
    })}>Quay lại bản phát hành trước</button>
    {status && <p role="status">{status}</p>}
  </details>
}
