import { useState } from 'react'
import { Link } from 'react-router'
import { Lines } from './Home'
import { reportWeek } from './evaluation'
import { researchContribution } from './research'
import { sensesByUnit } from './content'
import type { useDaily } from './Daily'
import type { Study } from './use-study'
import type { Workspace } from './workspace'

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ' phút ' + (seconds % 60) + ' giây'
}

export function EvaluationScreen({ workspace, study, daily }: { workspace: Workspace; study: Study; daily: ReturnType<typeof useDaily> }) {
  const [weeksBack, setWeeksBack] = useState(0)
  const [deep, setDeep] = useState(false)
  const anchor = new Date()
  anchor.setDate(anchor.getDate() - 7 * weeksBack)
  const report = reportWeek(workspace.state.evaluation ?? {}, anchor)
  const lastDay = new Date(report.end.getTime() - 1)
  return <>
    <h1>Thống kê học tập</h1>
    <Lines study={study} />
    <div className="actions">
      <button aria-pressed={weeksBack === 0} onClick={() => setWeeksBack(0)}>Tuần hiện tại</button>
      <button aria-pressed={weeksBack === 1} onClick={() => setWeeksBack(1)}>Báo cáo cuối tuần</button>
      <button aria-pressed={deep} onClick={() => setDeep(!deep)}>{deep ? 'Xem tóm tắt' : 'Xem chi tiết'}</button>
    </div>
    <section className="panel" aria-label="Báo cáo tuần">
      <h2>{weeksBack === 0 ? 'Tuần hiện tại' : weeksBack === 1 ? 'Tuần vừa kết thúc' : 'Tuần đã qua'}</h2>
      <p>{report.start.toLocaleDateString('vi')} – {lastDay.toLocaleDateString('vi')} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
      <dl>
        <dt>Thời gian học chủ động</dt><dd>{duration(report.activeMs)}</dd>
        <dt>Nhớ đúng độc lập</dt><dd>{report.independent} / {report.recallTotal} lượt gọi nhớ</dd>
        <dt>Lượt được hỗ trợ</dt><dd>{report.assisted}</dd>
      </dl>
      {deep && <>
        <p>Lượt có ghi nhận nhầm lẫn: {report.confusion} / {report.recallTotal} lượt gọi nhớ.</p>
        <h3>Kết quả đề luyện theo kỹ năng</h3>
        <p>Kết quả dùng để tự đánh giá trong ứng dụng.</p>
        <ul>{report.mock.map(({ label, correct, assisted, total }) =>
          <li key={label}>{label}: {correct}/{total} đúng độc lập · {assisted} được hỗ trợ</li>)}</ul>
      </>}
    </section>
    <Weakness study={study} daily={daily} />
    <section className="panel">
      <h2>Lịch sử phiên</h2>
      <div className="actions">
        <button onClick={() => setWeeksBack(weeksBack + 1)}>Tuần cũ hơn</button>
        <button disabled={weeksBack === 0} onClick={() => setWeeksBack(weeksBack - 1)}>Tuần mới hơn</button>
      </div>
      {report.rows.length ? <ul>{report.rows.map((entry) => <li key={entry.id}>
        <strong>{entry.title}</strong> · {new Date(entry.first).toLocaleString('vi')} · {duration(entry.activeMs)}
        {' · '}{entry.attempts.length} lượt
        {deep && <ul>{entry.attempts.map((attempt) => <li key={attempt.id}>
          {new Date(attempt.at).toLocaleTimeString('vi')} · {{
            correct_independent: 'Đúng độc lập', correct_assisted: 'Được hỗ trợ', incorrect: 'Chưa đúng', ungradable: 'Chưa chấm', skipped: 'Đã bỏ qua',
          }[attempt.outcome]}{attempt.assisted && attempt.outcome !== 'correct_assisted' ? ' · Được hỗ trợ' : ''}
        </li>)}</ul>}
      </li>)}</ul> : <p>Tuần này chưa có phiên được ghi nhận trên trình duyệt.</p>}
    </section>
    <ResearchConsentPanel workspace={workspace} report={report} />
  </>
}

function Weakness({ study, daily }: { study: Study; daily: ReturnType<typeof useDaily> }) {
  const names = sensesByUnit(study.pack?.entries)
  const missed = daily.memory?.units.filter(({ evidence }) => evidence.incorrect + evidence.assisted > 0) ?? []
  const rows = missed.flatMap(({ memoryUnitId, evidence }) => {
    const found = names.get(memoryUnitId)
    return found ? [{ ...found, ...evidence }] : []
  }).sort((a, b) => b.incorrect + b.assisted - a.incorrect - a.assisted).slice(0, 3)
  return <section className="panel">
    <h2>Cần luyện thêm</h2>
    {rows.length ? <ul>{rows.map(({ entry, sense, incorrect, assisted }) => <li key={sense.unitId}>
      <Link to={'/kham-pha/' + entry.id}><b lang="ja">{entry.text}</b> {sense.meaning}</Link> · {incorrect} sai · {assisted} có trợ giúp
    </li>)}</ul> : <p>{missed.length && !study.pack ? 'Kết nối và đăng nhập để hiện tên các mục hay sai.' : 'Chưa đủ lượt học để xác định điểm yếu.'}</p>}
  </section>
}

export function ResearchConsentPanel({ workspace, report }: { workspace: Workspace; report?: ReturnType<typeof reportWeek> }) {
  const [consenting, setConsenting] = useState(false)
  const [status, setStatus] = useState('')
  const consent = workspace.state.researchConsent
  const granted = consent?.version === 1 && consent.granted
  const eligible = report && researchContribution(consent, report, Date.now())
  return <section className="panel">
      <h2>Nghiên cứu</h2>
      <p>Chỉ có thể dùng tổng phút học và số lượt độc lập hoặc được hỗ trợ theo tuần. Thông báo phiên bản 1. Lựa chọn lưu trên trình duyệt này. Tổng hợp cần ít nhất 5 người đủ điều kiện.</p>
      {granted && report && <p>{eligible ? 'Dữ liệu có thể tổng hợp cho tuần đang xem: ' + eligible.activeMinutes + ' phút, '
        + eligible.independent + ' lượt độc lập, ' + eligible.assisted + ' lượt được hỗ trợ.'
        : 'Chỉ các tuần trọn vẹn sau khi đồng ý mới đủ điều kiện tổng hợp.'}</p>}
      <p role="status">{granted ? 'Đã đồng ý tham gia.' : 'Chưa tham gia.'} {status}</p>
      <button disabled={!workspace.ready || consenting} onClick={() => {
        setConsenting(true)
        setStatus('')
        void workspace.update((state) => ({
          ...state, researchConsent: { version: 1, granted: !granted, at: Date.now() },
        })).catch(() => setStatus('Chưa lưu được lựa chọn. Thử lại.')).finally(() => setConsenting(false))
      }}>{granted ? 'Rút đồng ý' : 'Đồng ý tham gia'}</button>
    </section>
}
