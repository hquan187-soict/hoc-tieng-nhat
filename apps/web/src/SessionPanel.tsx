import { useState } from 'react'
import { Link } from 'react-router'
import { contentLogin } from './content'
import type { useDaily } from './Daily'
import { buildPlan, defaultPlan, estimatedMinutesPerQuestion, planDraft, planModes, skills } from './planner'
import type { PlanMode, Skill } from './planner'
import type { Study } from './use-study'
import { localDay } from './workspace'
import type { Workspace } from './workspace'

export function SessionPanel({ study, workspace, daily: { memory }, online }: {
  study: Study; workspace: Workspace; daily: ReturnType<typeof useDaily>; online: boolean
}) {
  const [pendingMode, setPendingMode] = useState<PlanMode>()
  const [skill, setSkill] = useState<Skill>('all')
  const [minutes, setMinutes] = useState(3)
  const { state, apply } = workspace
  const { pack, lesson } = study
  const today = Math.floor((state.activeMs[localDay()] ?? 0) / 60_000)
  const plan = online && pack && memory ? buildPlan(pack, memory, state,
    { now: new Date(), skill: 'all', lesson: lesson && new Set(lesson.items) }) : undefined
  const paused = planDraft(state.drafts)
  const settings = state.plan ?? defaultPlan
  const overloaded = Boolean(plan && plan.due > plan.reviews)
  const quick = `/hoc?ke-hoach=1&phut=${minutes}&ky-nang=${skill}`
  return <section className="panel" aria-labelledby="session-title">
    <h2 id="session-title">Kế hoạch hôm nay</h2>
    <p>Đã học <strong>{today} / {state.minutes} phút</strong> · {today >= state.minutes ? 'Đã đạt mục tiêu' : `Còn ${state.minutes - today} phút`}</p>
    <progress aria-label="Tiến độ mục tiêu hôm nay" max={state.minutes} value={Math.min(today, state.minutes)} />
    {!plan && <p role="status">{!online ? 'Mở kết nối để lập kế hoạch.'
      : study.status === 'guest' ? contentLogin : study.status === 'failed' ? 'Chưa đọc được học liệu hoặc tiến độ. Tải lại trang để thử lại.'
        : study.status === 'empty' ? 'Chưa phát hành học liệu để lập kế hoạch.' : 'Đang chuẩn bị kế hoạch…'}</p>}
    {plan && <p>{plan.due} mục đến hạn · Phiên mới {plan.reviews} ôn, {plan.fresh} mới · Khoảng {plan.questions.length * estimatedMinutesPerQuestion} phút</p>}
    <div className="actions">
      {online && paused ? <Link className="button" to={`/hoc?nhap=${paused.id}`}>Tiếp tục kế hoạch</Link>
        : online && plan?.questions.length ? <Link className="button" to="/hoc?ke-hoach=1">Bắt đầu kế hoạch</Link>
        : <Link className="button" to="/kham-pha">Tra cứu học liệu</Link>}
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
  </section>
}
