import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { loadPack } from './content'
import type { useAccount } from './use-account'
import { localDay } from './workspace'
import type { Workspace } from './workspace'

type Account = ReturnType<typeof useAccount>
type Panel = Workspace['state']['panels'][number]
const labels: Record<Panel, string> = { plan: 'Kế hoạch hôm nay', drafts: 'Bài dang dở', progress: 'Tiến độ và điểm yếu' }

export function Today({ workspace, account, online }: { workspace: Workspace; account: Account; online: boolean }) {
  const [memory, setMemory] = useState<Awaited<ReturnType<Account['memory']>>['memory']>()
  const [studyNames, setStudyNames] = useState<Record<string, string>>({})
  const [hasExercises, setHasExercises] = useState(false)
  const [dragged, setDragged] = useState<Panel>()
  const { state, apply } = workspace
  const drafts = Object.values(state.drafts).filter((draft) => draft.results.length < draft.questionIds.length)
    .sort((a, b) => b.touchedAt - a.touchedAt).slice(0, 3)
  const today = Math.floor((state.activeMs[localDay()] ?? 0) / 60_000)
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - index)
    return state.activeMs[localDay(date)] ?? 0
  }).reduce((sum, value) => sum + value, 0)
  const due = memory?.units.filter((unit) => unit.card && unit.card.dueMs <= Date.now()).length ?? 0
  const weakness = memory?.units.filter((unit) => unit.evidence.incorrect + unit.evidence.assisted > 0)
    .sort((a, b) => b.evidence.incorrect + b.evidence.assisted - a.evidence.incorrect - a.evidence.assisted).slice(0, 3) ?? []
  useEffect(() => {
    let current = true
    account.memory().then(({ memory }) => { if (current) setMemory(memory) }, () => {})
    if (online) loadPack().then((pack) => {
      if (!current || !pack) return
      setHasExercises(pack.entries.some((entry) => entry.questions?.some((question) =>
        !pack.invalidQuestionRevisions?.includes(`p06-${pack.version}-${question.id}`))))
      setStudyNames(Object.fromEntries(pack.entries.flatMap((entry) =>
        entry.senses.map((sense) => [sense.unitId, entry.text]))))
    }, () => {})
    return () => { current = false }
  }, [online, account.owner?.ownerId])

  function move(panel: Panel, target: Panel) {
    if (panel === target) return
    apply((prior) => {
      const index = prior.panels.indexOf(target)
      const panels = prior.panels.filter((value) => value !== panel)
      panels.splice(index, 0, panel)
      return { ...prior, panels }
    })
  }

  return <>
    <h1>Hôm nay</h1>
    <div className="today-panels">
      {state.panels.map((panel, index) => <section className={panel === 'plan' ? 'plan' : 'panel'} key={panel}
        aria-labelledby={`today-${panel}`} onDragOver={(event) => { if (dragged) event.preventDefault() }}
        onDrop={(event) => { event.preventDefault(); if (dragged) move(dragged, panel); setDragged(undefined) }}>
        <header className="panel-heading">
          <h2 id={`today-${panel}`}>{labels[panel]}</h2>
          <div className="panel-move" aria-label={`Sắp xếp ${labels[panel]}`}>
            <span className="drag-handle" draggable={workspace.ready} aria-hidden="true" title="Kéo để sắp xếp"
              onDragStart={(event) => { event.dataTransfer.setData('text/plain', panel); setDragged(panel) }}
              onDragEnd={() => setDragged(undefined)}>⠿</span>
            <button type="button" aria-label={`Đưa ${labels[panel]} lên`} disabled={!workspace.ready || index === 0}
              onClick={() => move(panel, state.panels[index - 1])}>↑</button>
            <button type="button" aria-label={`Đưa ${labels[panel]} xuống`} disabled={!workspace.ready || index === state.panels.length - 1}
              onClick={() => move(panel, state.panels[index + 1])}>↓</button>
          </div>
        </header>
        {panel === 'plan' && <>
          <p>Đã học <strong>{today} / {state.minutes} phút</strong> · {today >= state.minutes ? 'Đã đạt mục tiêu' : `Còn ${state.minutes - today} phút`}</p>
          <progress aria-label="Tiến độ mục tiêu hôm nay" max={state.minutes} value={Math.min(today, state.minutes)} />
          <p>{due ? `${due} mục đến hạn · Ôn trước, sau đó luyện tập` : 'Chưa có lượt ôn đến hạn.'}</p>
          <div className="actions">
            {online && hasExercises ? <Link className="primary" to="/hoc?ke-hoach=1">Bắt đầu kế hoạch</Link> :
              <Link className="primary" to="/kham-pha">Khám phá học liệu</Link>}
            <label className="inline-field">Mục tiêu (phút)
              <select value={state.minutes} disabled={!workspace.ready} onChange={(event) => {
                const minutes = Number(event.target.value)
                apply((prior) => ({ ...prior, minutes }))
              }}>{[5, 10, 15, 20, 30, 45, 60].map((value) => <option key={value}>{value}</option>)}</select>
            </label>
          </div>
        </>}
        {panel === 'drafts' && (!drafts.length ? <p>Chưa có bài dang dở.</p> : <ul className="draft-list">
          {drafts.map((draft) => <li key={draft.id}>
            <Link to={`/hoc?nhap=${draft.id}`}>{draft.title}</Link>
            <span>Câu {Math.min(draft.results.length + 1, draft.questionIds.length)} / {draft.questionIds.length}</span>
          </li>)}
        </ul>)}
        {panel === 'progress' && <>
          <p><strong>{Math.floor(week / 60_000)} phút</strong> học trong 7 ngày gần đây.</p>
          <h3>Cần luyện thêm</h3>
          {weakness.length ? <ul>{weakness.map((unit) => <li key={unit.memoryUnitId}>
            {studyNames[unit.memoryUnitId] ?? unit.memoryUnitId} · {unit.evidence.incorrect} sai · {unit.evidence.assisted} có trợ giúp
          </li>)}</ul> : <p>Chưa đủ lượt học để xác định điểm yếu.</p>}
        </>}
      </section>)}
    </div>
  </>
}
