import { Ring, type useDaily } from './Daily'
import { nextLesson } from './Curriculum'
import { curriculumEntries, kana } from './curriculum-model'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { ContentPack } from '@htn/content'
import { contentLogin, loadPack } from './content'
import type { useAccount } from './use-account'
import { localDay } from './workspace'
import type { Workspace } from './workspace'
import { buildPlan, defaultPlan, estimatedMinutesPerQuestion, planDraft, planModes, skills } from './planner'
import type { PlanMode, Skill } from './planner'

type Account = ReturnType<typeof useAccount>
type Panel = Workspace['state']['panels'][number]
const labels: Record<Panel, string> = { plan: 'Kế hoạch hôm nay', drafts: 'Bài dang dở', progress: 'Tiến độ và điểm yếu' }

export function Today({ daily, workspace, account, online }: { daily: ReturnType<typeof useDaily>; workspace: Workspace; account: Account; online: boolean }) {
  const { memory, due, done, goal, streak, now } = daily
  const hour = now.getHours()
  const [studyNames, setStudyNames] = useState<Record<string, string>>({})
  const [pack, setPack] = useState<ContentPack | null>()
  const [planError, setPlanError] = useState(false)
  const [pendingMode, setPendingMode] = useState<PlanMode>()
  const [skill, setSkill] = useState<Skill>('all')
  const [minutes, setMinutes] = useState(3)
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
  const plan = online && pack && memory ? buildPlan(pack, memory, state, { now: new Date(), skill: 'all' }) : undefined
  const paused = planDraft(state.drafts)
  const settings = state.plan ?? defaultPlan
  const overloaded = Boolean(plan && plan.due > plan.reviews)
  const quick = `/hoc?ke-hoach=1&phut=${minutes}&ky-nang=${skill}`
  const weakness = memory?.units.filter((unit) => unit.evidence.incorrect + unit.evidence.assisted > 0)
    .sort((a, b) => b.evidence.incorrect + b.evidence.assisted - a.evidence.incorrect - a.evidence.assisted).slice(0, 3) ?? []
  useEffect(() => {
    let current = true
    setPlanError(false)
    if (online && account.owner) loadPack(account.owner).then((pack) => {
      if (!current) return
      setPack(pack ?? null)
      if (!pack) return
      setStudyNames(Object.fromEntries(pack.entries.flatMap((entry) =>
        entry.senses.map((sense) => [sense.unitId, entry.text]))))
    }, () => { if (current) setPlanError(true) })
    return () => { current = false }
  }, [online, account.owner])

  function move(panel: Panel, target: Panel) {
    if (panel === target) return
    apply((prior) => {
      const index = prior.panels.indexOf(target)
      const panels = prior.panels.filter((value) => value !== panel)
      panels.splice(index, 0, panel)
      return { ...prior, panels }
    })
  }

  const level = state.level ?? 'N5'
  const next = nextLesson(curriculumEntries(pack?.entries ?? [], level, 'jlpt'), state.completedUnits ?? {}, state.skippedUnits ?? [])
  const lesson = kana.find(item => item.id === next?.id)?.name ?? pack?.entries.find(item => item.id === next?.id)?.text
  return <>
    <div className="welcome"><h1>Hôm nay</h1>
      <span>{hour < 11 ? 'Chào buổi sáng' : hour < 14 ? 'Chào buổi trưa' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'}! {hour < 18 ? '☀️' : '🌙'}</span>
    </div>
    {account.owner && <Link className="badge" to="/on-tap?the=5">Ôn nhanh · 5 thẻ</Link>}
    <div className="metrics">
      <div className="panel">Thẻ cần ôn<strong>{due}</strong><Link className="primary" to="/on-tap">Ôn ngay</Link></div>
      <div className="panel">Chuỗi ngày<strong key={streak}>🔥 {streak}</strong><small>{streak ? 'ngày liên tiếp' : 'Bắt đầu hôm nay'}</small></div>
      <div className="panel">Mục tiêu ngày<Ring done={done} goal={goal} /></div>
    </div>
    <Link className="lesson" to="/lo-trinh"><b lang="ja">{lesson === 'Hiragana' ? 'あ' : lesson === 'Katakana' ? 'ア' : '学'}</b>
      <span>Bài tiếp theo · {level}<strong>{lesson ?? 'Xem lộ trình'}</strong></span><span aria-hidden="true">→</span></Link>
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
          {!plan && <p role="status">{!online ? 'Mở kết nối để lập kế hoạch.'
            : !account.owner ? contentLogin : planError ? 'Chưa đọc được học liệu hoặc tiến độ. Tải lại trang để thử lại.'
              : pack === null ? 'Chưa phát hành học liệu để lập kế hoạch.' : 'Đang chuẩn bị kế hoạch…'}</p>}
          {plan && <p>{plan.due} mục đến hạn · Phiên mới {plan.reviews} ôn, {plan.fresh} mới · Khoảng {plan.questions.length * estimatedMinutesPerQuestion} phút</p>}
          <div className="actions">
            {online && paused ? <Link className="primary" to={`/hoc?nhap=${paused.id}`}>Tiếp tục kế hoạch</Link>
              : online && plan?.questions.length ? <Link className="primary" to="/hoc?ke-hoach=1">Bắt đầu kế hoạch</Link>
              : <Link className="primary" to="/kham-pha">Khám phá học liệu</Link>}
            <label className="inline-field">Mục tiêu (phút)
              <select value={state.minutes} disabled={!workspace.ready} onChange={(event) => {
                const minutes = Number(event.target.value)
                apply((prior) => ({ ...prior, minutes }))
              }}>{[5, 10, 15, 20, 30, 45, 60].map((value) => <option key={value}>{value}</option>)}</select>
            </label>
            <Link to="/lich-hoc">Lịch học và dự báo</Link>
          </div>
          {overloaded && <p role="status">Còn lượt ôn ngoài phiên này. Bạn có thể chia thành phiên ngắn, tăng thời lượng hoặc chuyển sang Bù bài. Các lượt còn lại vẫn giữ ngày đến hạn.</p>}
          <details>
            <summary>Phiên nhanh và giới hạn</summary>
            <div className="fields">
              <div className="actions">
                <label className="inline-field">Phiên nhanh (phút)
                  <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
                    {[1, 3, 5, 10, 15].map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <label className="inline-field">Kỹ năng
                  <select value={skill} onChange={(event) => setSkill(event.target.value as Skill)}>
                    {Object.entries(skills).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                {online && pack && !paused && <Link to={quick}>Bắt đầu phiên nhanh</Link>}
              </div>
              <div className="actions">
                <label className="inline-field">Chế độ kế hoạch
                  <select disabled={!workspace.ready} value={pendingMode ?? settings.mode}
                    onChange={(event) => setPendingMode(event.target.value as PlanMode)}>
                    {Object.entries(planModes).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                {pendingMode && pendingMode !== settings.mode && <>
                  <button disabled={!workspace.ready} onClick={async () => {
                    const { reviewCap, newCap } = planModes[pendingMode]
                    try {
                      await workspace.update((prior) => ({ ...prior, plan: { mode: pendingMode, reviewCap, newCap } }))
                      setPendingMode(undefined)
                    } catch { /* Workspace reports the failed save. */ }
                  }}>Xác nhận đổi chế độ</button>
                  <button onClick={() => setPendingMode(undefined)}>Hủy đổi chế độ</button>
                </>}
              </div>
              <div className="actions">
                {([['reviewCap', 'Giới hạn ôn'], ['newCap', 'Giới hạn mục mới']] as const).map(([field, label]) => (
                  <label className="inline-field" key={field}>{label}
                    <input type="number" min={0} max={200} defaultValue={settings[field]}
                      key={`${field}-${settings[field]}`} disabled={!workspace.ready} onBlur={(event) => {
                        const value = event.currentTarget.valueAsNumber
                        if (!Number.isInteger(value) || value < 0 || value > 200) {
                          event.currentTarget.value = String(settings[field]); return
                        }
                        if (value !== settings[field]) apply((prior) => ({
                          ...prior, plan: { ...(prior.plan ?? defaultPlan), [field]: value },
                        }))
                      }} />
                  </label>
                ))}
              </div>
              <p>Mỗi câu ước tính một phút. Thời gian học ở trên tính khi đang trả lời trong bài tập. Nghe thụ động được theo dõi riêng trên iPhone.</p>
            </div>
          </details>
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
