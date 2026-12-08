import { useEffect, useState } from 'react'
import { calendarRange, forecast, studyCalendarFile } from './calendar-model'
import type { StudyTask } from './calendar-model'
import { download } from './download'
import { localDay } from './workspace'
import type { Workspace } from './workspace'
import type { useAccount } from './use-account'

const dateLabel = new Intl.DateTimeFormat('vi', { dateStyle: 'medium' })
const timeLabel = new Intl.DateTimeFormat('vi', { timeStyle: 'short' })
const inputTime = (date: Date) =>
  [date.getHours(), date.getMinutes()].map((value) => String(value).padStart(2, '0')).join(':')

export function StudyCalendar({ account, workspace }: {
  account: ReturnType<typeof useAccount>; workspace: Workspace
}) {
  const [anchor, setAnchor] = useState(() => new Date())
  const [view, setView] = useState<'week' | 'month'>('week')
  const [dueDates, setDueDates] = useState<number[]>()
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState<StudyTask>()
  const [title, setTitle] = useState('')
  const [day, setDay] = useState(localDay)
  const [time, setTime] = useState('19:00')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const tasks = Object.values(workspace.state.studyTasks ?? {}).sort((a, b) => a.startsAt - b.startsAt)
  const { start, end } = calendarRange(anchor, view)
  const visible = tasks.filter(({ startsAt }) => startsAt >= start.getTime() && startsAt < end.getTime())
  const finalDay = new Date(end.getTime() - 1)

  useEffect(() => {
    let current = true
    account.memory().then(({ memory }) => {
      if (current) setDueDates(memory.units.flatMap(({ card }) => card ? [card.dueMs] : []))
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [])

  function edit(task?: StudyTask) {
    const date = new Date(task?.startsAt ?? anchor)
    setEditing(task)
    setTitle(task?.title ?? '')
    setDay(localDay(date))
    setTime(task ? inputTime(date) : '19:00')
    setStatus('')
  }

  function move(offset: -1 | 1) {
    if (view === 'month') setAnchor(new Date(start.getFullYear(), start.getMonth() + offset, 1))
    else setAnchor(new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset * 7))
  }

  return <>
    <h1>Lịch học</h1>
    <section className="panel">
      <h2>Dự báo tải ôn</h2>
      <p>Dựa vào lịch FSRS hiện tại, gồm mục quá hạn. Chưa tính lần lặp sau hôm nay, học liệu mới hoặc lượt từ thiết bị chưa đồng bộ.</p>
      {dueDates ? <ul>{forecast(dueDates, new Date()).map(({ days, count }) =>
        <li key={days}>{days} ngày · {count} mục dự kiến</li>)}</ul>
        : <p role="status">{failed ? 'Chưa đọc được lịch ôn.' : 'Đang đọc lịch ôn…'}</p>}
    </section>
    <section className="panel knowledge-detail">
      <h2>Việc học</h2>
      <div className="actions">
        <button className={view === 'week' ? 'primary' : undefined} aria-pressed={view === 'week'} onClick={() => setView('week')}>Tuần</button>
        <button className={view === 'month' ? 'primary' : undefined} aria-pressed={view === 'month'} onClick={() => setView('month')}>Tháng</button>
        <button onClick={() => move(-1)}>Kỳ trước</button>
        <button onClick={() => setAnchor(new Date())}>Hôm nay</button>
        <button onClick={() => move(1)}>Kỳ sau</button>
      </div>
      <p aria-live="polite">{dateLabel.formatRange(start, finalDay)}</p>
      {visible.length ? <ul className="draft-list">{visible.map((task) =>
        <li key={task.id}><div className="actions">
          <span className="source-reference">{dateLabel.format(task.startsAt)} · {timeLabel.format(task.startsAt)} · {task.title}</span>
          <button disabled={saving} onClick={() => edit(task)} aria-label={`Sửa lịch ${task.title}`}>Sửa lịch</button>
        </div></li>)}</ul> : <p>Chưa có việc trong khoảng này.</p>}
      <form className="fields" onSubmit={async (event) => {
        event.preventDefault()
        if (saving || !workspace.ready) return
        const text = title.trim()
        const value = new Date(`${day}T${time}`)
        if (!text || !Number.isFinite(value.getTime()) || value.getUTCFullYear() > 9999 || localDay(value) !== day || inputTime(value) !== time) {
          setStatus('Kiểm tra lại tên việc và ngày giờ.'); return
        }
        const task = { id: editing?.id ?? crypto.randomUUID(), title: text, startsAt: value.getTime() }
        setSaving(true)
        try {
          await workspace.update((prior) => ({ ...prior, studyTasks: { ...prior.studyTasks, [task.id]: task } }))
          setAnchor(value)
          setEditing(undefined)
          setTitle('')
          setStatus('Đã lưu lịch việc học.')
        } catch { setStatus('Chưa lưu được lịch. Thử lại.') }
        finally { setSaving(false) }
      }}>
        <h3>{editing ? 'Đổi lịch việc học' : 'Thêm việc học'}</h3>
        <label className="field">Tên việc <input required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <div className="actions">
          <label className="inline-field">Ngày <input type="date" required min="1970-01-01" max="9999-12-31" value={day} onChange={(event) => setDay(event.target.value)} /></label>
          <label className="inline-field">Giờ <input type="time" required value={time} onChange={(event) => setTime(event.target.value)} /></label>
          <button className="primary" disabled={saving || !workspace.ready}>Lưu việc học</button>
          {editing && <button type="button" disabled={saving} onClick={() => edit()}>Hủy sửa</button>}
        </div>
      </form>
      {status && <p role="status">{status}</p>}
      <div className="actions">
        <button disabled={!tasks.length} onClick={() => {
          download('lich-hoc.ics', studyCalendarFile(tasks, new Date()), 'text/calendar;charset=utf-8')
        }}>Xuất lịch ICS</button>
      </div>
    </section>
  </>
}
