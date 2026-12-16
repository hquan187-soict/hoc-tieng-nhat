import { openDB } from 'idb'
import { useEffect, useState } from 'react'
import { JLPTScreen } from '../src/JLPTScreen'
import { useWorkspace } from '../src/workspace'
import type { ActiveFixture as Active } from './p14-release'

const route = '/__p14-fixture-release/'

async function verify(bytes: ArrayBuffer, expected: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== expected) {
    throw new Error('Sai SHA-256 bản thu fixture.')
  }
}

// Loopback preview only. The synthetic fixture has one listening item and one track.
export function StoredFixture() {
  const workspace = useWorkspace('p14-stored-fixture')
  const [ready, setReady] = useState<{ release: Active; url: string }>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { if (ready) URL.revokeObjectURL(ready.url) }, [ready])

  async function run(action: 'snapshot' | 'download' | 'open') {
    setBusy(true)
    setReady(undefined)
    setMessage('')
    try {
      const db = await openDB('p14-preview-audio', 1, { upgrade(db) { db.createObjectStore('fixture') } })
      try {
        if (action === 'snapshot') {
          const response = await fetch(route + 'active', { cache: 'no-store' })
          if (!response.ok) throw new Error('Không tải được bản fixture.')
          await db.put('fixture', await response.json(), 'active')
        }
        const release: Active | undefined = await db.get('fixture', 'active')
        if (!release) throw new Error('Chưa lưu bản fixture.')
        const [track] = release.tracks
        const item = release.sets.flatMap(set => set.items).find(q => q.skill === 'listening')
        const path = route + release.version + '/audio/' + track.id
        if (release.tracks.length !== 1 || track.license !== 'FIXTURE' || !item || item.recording !== path) {
          throw new Error('Sai liên kết bản thu fixture.')
        }
        const key = [release.version, track.id, track.sha256]
        if (action === 'download') {
          const response = await fetch(path, { cache: 'no-store' })
          if (!response.ok) throw new Error('Không tải được bản thu fixture.')
          const bytes = await response.arrayBuffer()
          await verify(bytes, track.sha256)
          await db.put('fixture', bytes, key)
        }
        const bytes: ArrayBuffer | undefined = await db.get('fixture', key)
        if (!bytes) throw new Error('Thiếu bản thu ' + track.id + ' · bản ' + release.version)
        await verify(bytes, track.sha256)
        const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
        item.recording = url
        setReady({ release, url })
      } finally { db.close() }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không mở được fixture.')
    } finally { setBusy(false) }
  }

  return <main>
    <h1>Kiểm bản thu tổng hợp · IndexedDB</h1>
    <button disabled={busy} onClick={() => void run('snapshot')}>Lưu đề đang dùng</button>
    <button disabled={busy} onClick={() => void run('download')}>Tải bản thu</button>
    <button disabled={busy} onClick={() => void run('open')}>Mở từ kho</button>
    {message && <p role="alert">{message}</p>}
    {ready && <>
      <p role="status">Bản {ready.release.version} · {ready.release.packCount} pack · {ready.release.tracks[0].id}</p>
      <JLPTScreen workspace={workspace} release={ready.release} />
    </>}
  </main>
}
