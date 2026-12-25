import { Postcard, type Segment } from './Postcard'
import { useEffect, useState } from 'react'
import type { Level } from './curriculum-model'
import { accountRequest, apiOrigin, clearLogin, type OwnerSession } from './auth'
import type { MockRelease } from './jlpt'

type Reference = { id: string; bytes: number; sha256: string }
export type Track = { id: string; kind: 'reading' | 'listening'; level: string; content: string; question: string
  segments?: Segment[]; choices: string[]; answer: string; explanation: string }
export type Catalog = MockRelease & { generation: number; packs: Reference[]; tracks: Reference[]; lessons: Track[]; course?: unknown }

async function digest(data: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function catalog(owner: OwnerSession, version?: number) {
  const value = await accountRequest(version ? 'content-v2/' + version : 'content-v2', owner) as {
    manifestPayload: string; sha256: string; generation: number; invalidated: string[]
  }
  if (await digest(new TextEncoder().encode(value.manifestPayload).buffer) !== value.sha256) throw Error('INVALID_MANIFEST')
  const release = JSON.parse(value.manifestPayload) as Catalog & { fixture: boolean; schemaVersion: number }
  if (release.fixture !== false || release.schemaVersion !== 2 || (version && release.version !== version) ||
      !release.packs.length || release.packs.length > 64) throw Error('INVALID_RELEASE')
  return { ...release, invalidated: value.invalidated, generation: value.generation }
}

export function useCatalog(owner?: OwnerSession) {
  const [result, set] = useState<Catalog | null | false | undefined>(() =>
    owner ? false : undefined)
  useEffect(() => {
    let live = true
    if (owner) {
      accountRequest('content', owner).then(value => value === null ? catalog(owner) : undefined)
        .then(value => { if (live) set(value) }, () => { if (live) set(null) })
    }
    return () => { live = false }
  }, [owner])
  return result
}

export async function recordingBlob(owner: OwnerSession, release: Catalog, id: string, signal: AbortSignal) {
  const ref = release.tracks.find(t => t.id === id)
  if (!ref || !/^[a-z0-9-]+$/.test(id)) throw Error('INVALID_TRACK')
  const response = await fetch(apiOrigin() + '/api/v1/content-v2/' + release.version + '/audio/' + id, {
    headers: { Authorization: 'Bearer ' + owner.accessToken }, redirect: 'error', cache: 'no-store', signal,
  })
  if (response.status === 401) clearLogin(owner)
  const data = await response.arrayBuffer()
  if (!response.ok || data.byteLength !== ref.bytes || await digest(data) !== ref.sha256) throw Error('INVALID_AUDIO')
  return new Blob([data], { type: 'audio/mp4' })
}

export function Recording({ owner, release, id, lesson }: { lesson?: Track; owner: OwnerSession; release: Catalog; id: string }) {
  const [src, set] = useState('')
  const [failed, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    async function load() {
      const blob = await recordingBlob(owner, release, id, controller.signal)
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      set(url)
    }
    load().catch(() => { if (!controller.signal.aborted) fail(true) })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [release, owner, id])
  return failed ? <p role="alert">Chưa tải được âm thanh.</p> : src
    ? lesson ? <Postcard src={src} lesson={lesson} onError={() => fail(true)} /> : <audio controls onError={() => fail(true)} src={src} aria-label="Bản thu câu nghe" /> : <p>Đang tải âm thanh…</p>
}

export function Lessons({ owner, release, kind, level }: { owner: OwnerSession; release: Catalog; kind: Track['kind']; level: Level }) {
  const all = release.lessons.filter(item => item.kind === kind)
  const levels = [...new Set(all.map(item => item.level))].sort().reverse()
  const [line, setLine] = useState(levels.includes(level) ? level as string : levels[0])
  const items = all.filter(item => item.level === line)
  const [id, select] = useState('')
  const [answer, choose] = useState('')
  const lesson = items.find(item => item.id === id) ?? items[0]
  return <section className="panel knowledge-detail fields lesson-panel">
    <div className="seg" role="group" aria-label="Cấp độ">{levels.map(item => <button key={item} type="button" aria-pressed={line === item}
      onClick={() => { setLine(item); select(''); choose('') }}>{item}</button>)}</div>
    <label className="field">{kind === 'reading' ? 'Bài đọc' : 'Bài nghe'}
      <select value={lesson.id} onChange={event => { select(event.target.value); choose('') }}>
        {items.map(item => <option key={item.id} value={item.id}>Bài {Number(item.id.split('-').at(-1))}</option>)}
      </select>
    </label>
    {kind === 'reading' ? <p lang="ja">{lesson.content}</p> :
      <Recording lesson={lesson} key={lesson.id} owner={owner} release={release} id={lesson.id} />}
    <h2 lang="ja">{lesson.question}</h2>
    <div className="actions">{lesson.choices.map(option =>
      <button key={option} aria-pressed={answer === option} onClick={() => choose(option)}>{option}</button>)}</div>
    {answer && <p role="status">{answer === lesson.answer ? 'Đúng' : 'Chưa đúng'} · {lesson.explanation}</p>}
  </section>
}
