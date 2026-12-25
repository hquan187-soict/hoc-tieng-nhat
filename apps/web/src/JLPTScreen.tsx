import { useEffect, useRef, useState } from 'react'
import { Train } from './art'
import { Recording, useCatalog } from './catalog'
import { estimatedMinutesPerQuestion } from './planner'
import type { OwnerSession } from './auth'
import { Link } from 'react-router'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import { logAttempt } from './evaluation'
import type { SessionIdentity, StudySkill } from './evaluation'
import { jlptModes, jlptQuestions, jlptSkills, mockQuestionRevision } from './jlpt'
import type { JLPTMode, MockRelease, MockSet } from './jlpt'
import { speakJapanese } from './skills-speech'
import { useStudyTime } from './workspace'
import { isUuid } from '@htn/contracts'
import type { Workspace, WorkspaceState } from './workspace'

const skills = Object.keys(jlptSkills) as StudySkill[]
const nextPractice: Record<StudySkill, [string, string]> = {
  recall: ['/kham-pha', 'Ôn nghĩa và cách đọc của các từ đã nhầm.'],
  grammar: ['/hoc', 'Ôn cấu trúc của câu sai rồi làm lại bài ngữ pháp.'],
  reading: ['/hoc/ky-nang', 'Đọc lại đoạn mẫu, gạch điều kiện và mốc thời gian.'],
  listening: ['/hoc/ky-nang', 'Nghe lại với bản chép lời rồi thử nghe không nhìn chữ.'],
}

function lastResult(sessions: WorkspaceState['evaluation'], id: string) {
  const last = Object.values(sessions ?? {}).filter(({ mock, attempts }) => mock?.setId === id && attempts.length)
    .sort((a, b) => b.attempts.at(-1)!.at - a.attempts.at(-1)!.at)[0]
  return last && `${last.attempts.filter(({ outcome }) => outcome === 'correct_independent').length}/${last.attempts.length} câu đúng`
}

// The draft is only a cursor. Committed answers come from the same owner’s local evaluation.
function resumeDemo(state: WorkspaceState, key: string, version: number, set: MockSet) {
  const d = state.demoDraft
  if (!d || d.key !== key || !isUuid(d.id) || !skills.includes(d.skill as StudySkill) ||
      (d.mode !== 'full' && d.mode !== 'mini' && d.mode !== 'skill')) return
  const skill = d.skill as StudySkill
  const items = jlptQuestions(set.level, d.mode, skill, set)
  const valid = (i: number, value: number) => Number.isInteger(value) && value >= 0 && value < items[i].options.length
  if (!Number.isInteger(d.index) || d.index < 0 || d.index >= items.length) return
  let selected: number | undefined
  try {
    const pick = JSON.parse(localStorage.getItem('p14:pick:' + key) ?? 'null')
    if (pick?.id === d.id && pick.index === d.index && valid(d.index, pick.value)) selected = pick.value
  } catch { /* A damaged pending pick cannot override saved attempts. */ }
  const previous = state.evaluation?.[d.id]
  if (previous && (!Array.isArray(previous.attempts) || previous.id !== d.id || previous.kind !== 'mock' || previous.mock?.version !== version ||
      previous.mock.setId !== set.id || previous.mock.revision !== set.revision)) return
  const attempts = previous?.attempts ?? []
  if (attempts.length !== d.index) return
  const answers: (number | null)[] = []
  for (const [i, attempt] of attempts.entries()) {
    const a = attempt?.mockAnswer
    if (!attempt || attempt.id !== d.id + '/' + items[i].id || !a ||
        a.revision !== mockQuestionRevision(version, set, items[i].id) ||
        (a.selected !== null && !valid(i, a.selected))) return
    answers.push(a.selected)
  }
  return { id: d.id, mode: d.mode as JLPTMode, skill, answers, selected }
}

export function JLPTScreen({ workspace, release: supplied, draftKey: suppliedKey, owner }: { owner?: OwnerSession; workspace: Workspace; release?: MockRelease; draftKey?: string }) {
  const published = useCatalog(owner)
  const release = published || supplied
  const [level, setLevel] = useState<Level>('N5')
  const [mode, setMode] = useState<JLPTMode>('mini')
  const [skill, setSkill] = useState<StudySkill>('recall')
  const [run, setRun] = useState<{ identity: SessionIdentity; set?: MockSet }>()
  const session = run?.identity
  const [setId, setSetId] = useState('')
  const [answers, setAnswers] = useState<(number | null)[]>([])
  const [selected, setSelected] = useState<number>()
  const [reviewing, setReviewing] = useState(false)
  const [audioError, setAudioError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const available = release?.sets.filter((set) => set.level === level) ?? []
  const currentSet = available.find((set) => set.id === setId) ?? available[0]
  const selectable = release && currentSet ? { ...currentSet, items: currentSet.items.filter(({ id }) =>
    !release.invalidated.includes(mockQuestionRevision(release.version, currentSet, id))) } : undefined
  const draftKey = published && owner && currentSet
    ? JSON.stringify([owner.ownerId, published.version, currentSet.id, currentSet.revision]) : suppliedKey
  const questions = release && !session && !selectable ? [] : jlptQuestions(level, mode, skill, run?.set ?? selectable)
  const index = answers.length - Number(reviewing)
  const question = questions[index]
  const finished = Boolean(session && !question)
  useStudyTime(session && !finished ? session : undefined, workspace.apply)
  useEffect(() => { if (session) heading.current?.focus() }, [session, index])
  useEffect(() => () => window.speechSynthesis?.cancel(), [])

  const draft = draftKey && workspace.ready && !session && release && selectable
    ? resumeDemo(workspace.state, draftKey, release.version, selectable) : undefined

  function start(saved?: ReturnType<typeof resumeDemo>) {
    const id = saved?.id ?? crypto.randomUUID()
    const nextMode = saved?.mode ?? mode
    if (saved) {
      setMode(saved.mode)
      setSkill(saved.skill)
      setAnswers(saved.answers)
      setSelected(saved.selected)
    } else if (draftKey) {
      workspace.apply(state => ({ ...state, demoDraft: { key: draftKey, id, mode, skill, index: 0 } }))
    }
    setRun({ set: selectable, identity: {
      id, title: 'JLPT ' + level + ' · ' + jlptModes[nextMode], kind: 'mock',
      ...(release && selectable && { mock: { version: release.version, setId: selectable.id, revision: selectable.revision } }),
    } })
  }

  function choose(value: number) {
    setSelected(value)
    // A reload can interrupt an async IndexedDB write immediately after a radio click.
    if (draftKey && session) {
      try {
        localStorage.setItem('p14:pick:' + draftKey, JSON.stringify({ id: session.id, index, value }))
        setSaveError('')
      } catch { setSaveError('Không lưu được lựa chọn tạm trên máy.') }
    }
  }

  async function advance(answer: number | null) {
    if (!session || !question || saving) return
    setSaving(true)
    setSaveError('')
    try {
      const mockAnswer = run?.set && session.mock ? {
        revision: mockQuestionRevision(session.mock.version, run.set, question.id), selected: answer,
      } : undefined
      await workspace.update((state) => {
        if (draftKey) {
          const d = state.demoDraft
          if (!d || d.key !== draftKey || d.id !== session.id || d.index !== index) throw new Error('Stale draft')
          state = { ...state, demoDraft: index + 1 === questions.length ? undefined :
            { ...d, index: index + 1 } }
        }
        return { ...state, evaluation: logAttempt(state.evaluation, session, {
          eventId: session.id + '/' + question.id, occurredAt: new Date().toISOString(),
          outcome: answer === null ? 'skipped' : answer === question.correct ? 'correct_independent' : 'incorrect',
          mode: 'recognition',
        }, question.skill, mockAnswer) }
      })
      if (draftKey) {
        try { localStorage.removeItem('p14:pick:' + draftKey) } catch { /* stale index is ignored */ }
      }
      window.speechSynthesis?.cancel()
      setAnswers([...answers, answer])
      setSelected(undefined)
      setAudioError('')
      setReviewing(mode === 'mini')
    } catch { setSaveError('Chưa lưu được câu trả lời. Hãy thử lại.') }
    finally { setSaving(false) }
  }

  const retired = (id: string) => Boolean(release && session?.mock && run?.set &&
    release.invalidated.includes(mockQuestionRevision(session.mock.version, run.set, id)))
  const breakdown = skills.flatMap((key) => {
    const items = questions.map((item, i) => ({ item, answered: answers[i] })).filter(({ item }) => item.skill === key && !retired(item.id))
    return items.length ? [{ key, total: items.length, correct: items.filter(({ item, answered }) => item.correct === answered).length,
      skipped: items.filter(({ answered }) => answered === null).length }] : []
  })
  if (!published && published !== undefined) return <><h1>Luyện đề JLPT</h1>
    <p role="status">{published === false ? 'Đang tải đề…' : 'Chưa tải được đề.'}</p></>
  return <>
    <h1>Luyện đề JLPT</h1>
    <p>Đề mẫu tự soạn N5–N3 để luyện tập. Kết quả là số câu đúng trong đề mẫu, không quy đổi thành điểm JLPT chính thức.</p>
    {!session && <div className="shelf shelf-row" role="group" aria-label="Cấp độ">{levels.map((item) =>
      <button type="button" key={item} data-level={item} aria-pressed={item === level} onClick={() => setLevel(item)}>
        <Train level={item} /><span><b className="line-tag">{item}</b>
          <small>{release ? release.sets.filter((set) => set.level === item).length + ' đề' : 'đề mẫu ngắn'}</small></span>
      </button>)}</div>}
    {!session && release && (available.length ? <div className="tickets papers" role="group" aria-label="Đề" data-level={level}>
      {available.map((item, i) => <button type="button" key={item.id} data-set={item.id} aria-pressed={item === currentSet}
        className={item === currentSet ? 'ticket ticket-now' : 'ticket'} onClick={() => setSetId(item.id)}>
        <strong>{level} · Đề {i + 1}</strong>
        <span>{item.items.length} câu · khoảng {item.items.length * estimatedMinutesPerQuestion} phút</span>
        <small>{lastResult(workspace.state.evaluation, item.id) ?? 'Chưa làm'}</small>
      </button>)}</div> : <p>Chưa có đề {level}.</p>)}
    {!session && <section className="panel fields" aria-label="Chọn đề">
      <label className="field">Chế độ<select value={mode} onChange={(event) => setMode(event.target.value as JLPTMode)}>
        {Object.entries(jlptModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {mode === 'skill' && <label className="field">Kỹ năng<select value={skill} onChange={(event) => setSkill(event.target.value as StudySkill)}>
        {skills.map((key) => <option key={key} value={key}>{jlptSkills[key]}</option>)}
      </select></label>}
      <p>{questions.length} câu · {mode === 'mini' ? 'Giải thích sau từng câu.' : 'Xem đáp án khi nộp hết bài.'}</p>
      {draft ? <button className="primary" onClick={() => start(draft)}>Tiếp tục · {jlptModes[draft.mode]} · Câu {draft.answers.length + 1}</button>
        : <button className="primary" disabled={!workspace.ready || !questions.length} onClick={() => start()}>Bắt đầu</button>}
    </section>}
    {session && question && <section className="panel fields" aria-labelledby="jlpt-question"
      data-paper={session.mock && [session.mock.setId, session.mock.revision, session.mock.version].join(' · ')}>
      <h2 ref={heading} id="jlpt-question" tabIndex={-1}>{question.section} · Câu {index + 1}/{questions.length}</h2>
      {question.passage && <p lang="ja">{question.passage}</p>}
      {question.trackId && published && owner && !reviewing &&
        <Recording key={question.trackId} id={question.trackId} owner={owner} release={published} />}
      {question.recording && !reviewing && <audio aria-label="Bản thu câu nghe" controls preload="none" src={question.recording} />}
      {question.audio && !question.trackId && !question.recording && !reviewing && <>
        <button type="button" onClick={() => {
          setAudioError('')
          const unavailable = () => setAudioError('Thiết bị chưa phát được giọng Nhật. Bạn có thể bỏ qua câu nghe.')
          if (!speakJapanese(question.audio!, 1, unavailable)) unavailable()
        }}>Nghe câu mẫu</button>
        {audioError && <p role="status">{audioError}</p>}
      </>}
      {reviewing ? <>
        <p>{question.prompt}</p>
        <p role="status">{answers[index] === null ? 'Đã bỏ qua.' : answers[index] === question.correct ? 'Đúng.' : 'Chưa đúng.'} {question.explanation}</p>
        {question.audio && <p lang="ja">{question.audio}</p>}
        <button type="button" className="primary" onClick={() => setReviewing(false)}>{index + 1 === questions.length ? 'Xem kết quả' : 'Câu tiếp theo'}</button>
      </> : <form className="fields" onSubmit={(event) => { event.preventDefault(); if (selected !== undefined) void advance(selected) }}>
        <fieldset disabled={saving}>
          <legend>{question.prompt}</legend>
          {question.options.map((option, i) => <label className="check" key={option}>
            <input name="answer" type="radio" checked={selected === i} onChange={() => choose(i)} />{option}
          </label>)}
        </fieldset>
        <div className="actions">
          <button className="primary" disabled={selected === undefined || saving}>{mode === 'mini' ? 'Kiểm tra' : index + 1 === questions.length ? 'Nộp bài' : 'Lưu và tiếp tục'}</button>
          <button type="button" disabled={saving} onClick={() => void advance(null)}>Bỏ qua câu</button>
        </div>
        {saveError && <p role="status">{saveError}</p>}
      </form>}
    </section>}
    {finished && <section className="panel" aria-labelledby="jlpt-result">
      <h2 ref={heading} id="jlpt-result" tabIndex={-1}>Kết quả đề mẫu</h2>
      <p>{breakdown.reduce((sum, item) => sum + item.correct, 0)}/{breakdown.reduce((sum, item) => sum + item.total, 0)} câu đúng</p>
      <ul>{breakdown.map(({ key, correct, total, skipped }) =>
        <li key={key}>{jlptSkills[key]} · {correct}/{total} đúng · {skipped} bỏ qua</li>)}</ul>
      <h3>Gợi ý ôn tiếp</h3>
      <ul>{breakdown.filter(({ correct, total }) => correct < total).map(({ key }) =>
        <li key={key}>{release ? nextPractice[key][1] : <Link to={nextPractice[key][0]}>{nextPractice[key][1]}</Link>}</li>)}</ul>
      {breakdown.every(({ correct, total }) => correct === total) && <p>Thử chế độ đầy đủ hoặc một cấp độ khác để kiểm tra thêm.</p>}
      <h3>Xem lại bài</h3>
      <ol>{questions.map((item, i) => <li key={item.id}>
        <p>{item.prompt} · {answers[i] === null ? 'Đã bỏ qua' : item.options[answers[i]!]}</p>
        {retired(item.id) ? <p>Câu đã đính chính. Giữ câu trả lời trong lịch sử và bỏ khỏi điểm.</p>
          : <p>Đáp án đúng · {item.options[item.correct]}. {item.explanation}</p>}
        {item.audio && <p lang="ja">{item.audio}</p>}
      </li>)}</ol>
      <button onClick={() => { setAnswers([]); setRun(undefined) }}>Chọn đề khác</button>
    </section>}
  </>
}
