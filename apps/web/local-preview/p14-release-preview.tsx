import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { JLPTScreen } from '../src/JLPTScreen'
import { reportWeek } from '../src/evaluation'
import type { EvaluationSession } from '../src/evaluation'
import { mockQuestionRevision } from '../src/jlpt'
import type { MockRelease, MockSet } from '../src/jlpt'
import { useWorkspace } from '../src/workspace'
import { readWorkerSets } from './p14-worker-reader'
import { StoredFixture } from './p14-stored-fixture'
import '../src/app.css'

type FixtureRelease = MockRelease & { generation: number; packCount: number }
type WorkerRelease = Omit<FixtureRelease, 'sets'> & { manifestPayload: string; sha256: string;
  sets: (Omit<MockSet, 'items'> & { items: (MockSet['items'][number] & { trackId?: string })[] })[] }
const workerFixture = new URLSearchParams(location.search).has('worker')
const workerPath = '/api/v1/content-v2'

async function readRelease(version: number | 'active'): Promise<FixtureRelease> {
  const path = workerFixture ? workerPath + (version === 'active' ? '' : `/${version}`) : `/__p14-fixture-release/${version}`
  const response = await fetch(path, { cache: 'no-store' })
  if (!response.ok) throw new Error('Không tải được bản fixture.')
  if (!workerFixture) return response.json()
  const release: WorkerRelease = await response.json()
  if (version !== 'active' && release.version !== version) throw new Error('Sai bản lưu trữ.')
  const sets = await readWorkerSets(release, async id => {
    const pack = await fetch(`${workerPath}/${release.version}/pack/${id}`, { cache: 'no-store' })
    if (!pack.ok) throw new Error('Không tải được pack.')
    return pack.json()
  })
  return { ...release, sets: sets.map((set) => ({ ...set, items: set.items.map(({ trackId, ...item }) => ({
    ...item, ...(trackId && { recording: `${workerPath}/${release.version}/audio/${trackId}` }),
  })) })) }
}

function Preview() {
  const workspace = useWorkspace(workerFixture ? 'p14-worker-fixture-e08' : 'p14-synthetic-e08')
  const [release, setRelease] = useState<FixtureRelease>()
  const [archive, setArchive] = useState<{ session: EvaluationSession; set: MockSet }>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function refresh() {
    setLoading(true)
    setError('')
    try { setRelease(await readRelease('active')) }
    catch { setError('Chưa tải được bản fixture.') }
    finally { setLoading(false) }
  }
  useEffect(() => { void refresh() }, [])

  async function openArchive(session: EvaluationSession) {
    setArchive(undefined)
    setLoading(true)
    setError('')
    try {
      const identity = session.mock!
      const archived = await readRelease(identity.version)
      const set = archived.sets.find(({ id, revision }) => id === identity.setId && revision === identity.revision)
      if (archived.version !== identity.version || !set || session.attempts.some(({ mockAnswer }) => {
        const item = set.items.find(q => mockQuestionRevision(archived.version, set, q.id) === mockAnswer?.revision)
        const index = mockAnswer?.selected
        return !item || index === undefined || (index !== null && (!Number.isInteger(index) || index < 0 || index >= item.options.length))
      })) throw new Error('Không tìm được revision.')
      setArchive({ session, set })
    } catch { setError('Chưa tải được đề trong lịch sử.') }
    finally { setLoading(false) }
  }

  const evaluation = workspace.state.evaluation ?? {}
  const history = Object.values(evaluation).filter((session) => session.mock && session.attempts.length)
  const report = reportWeek(evaluation, new Date(), false, release?.invalidated)
  const retired = new Set(release?.invalidated)
  return <main>
    <p>Dữ liệu giả P14 · {workerFixture ? 'CMS và Worker v2 local' : 'Kiểm local, tách khỏi CMS và catalog'}</p>
    {release && <p role="status">Bản đang dùng {release.version} · {release.packCount} pack</p>}
    <button type="button" onClick={() => void refresh()} disabled={loading}>Tải lại bản fixture</button>
    {error && <p role="alert">{error}</p>}
    {release && <JLPTScreen workspace={workspace} release={release} />}
    <section className="panel" aria-label="Lịch sử fixture">
      <h2>Lịch sử fixture</h2>
      <ul>{report.mock.map(({ label, correct, total }) => <li key={label}>{label}: {correct}/{total} đúng độc lập</li>)}</ul>
      {history.map((session) => <p key={session.id}>
        <button type="button" disabled={loading} onClick={() => void openArchive(session)}>
          Mở {session.mock?.setId} · {session.mock?.revision} · Bản {session.mock?.version}
        </button> · {session.attempts.length} lượt đã ghi
      </p>)}
      {archive && <article aria-label="Đề lưu trữ">
        <h3>{archive.set.id} · {archive.set.revision} · Bản {archive.session.mock?.version}</h3>
        {archive.session.attempts.flatMap(({ id, mockAnswer }) => {
          const item = archive.set.items.find((q) => mockQuestionRevision(archive.session.mock!.version, archive.set, q.id) === mockAnswer?.revision)
          if (!item || !mockAnswer) return []
          return [<section key={id}>
            <p>{item.prompt} · {mockAnswer.selected === null ? 'Đã bỏ qua' : item.options[mockAnswer.selected]}</p>
            <p>{item.explanation}{retired.has(mockAnswer.revision) && ' · Đã đính chính, không tính điểm.'}</p>
            {item.source && <p>{item.source.attribution} · {item.source.license} · {item.source.url}</p>}
            {item.recording && <audio aria-label="Bản thu lưu trữ" controls preload="none" src={item.recording} />}
          </section>]
        })}
      </article>}
    </section>
  </main>
}

const stored = !workerFixture && new URLSearchParams(location.search).has('stored')
createRoot(document.getElementById('root')!).render(stored ? <StoredFixture /> : <Preview />)
