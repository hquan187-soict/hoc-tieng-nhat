import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { levels } from './curriculum-model'
import type { Level } from './curriculum-model'
import { logAttempt } from './evaluation'
import type { SessionIdentity, StudySkill } from './evaluation'
import { jlptModes, jlptQuestions, jlptSkills } from './jlpt'
import type { JLPTMode } from './jlpt'
import { speakJapanese } from './skills-speech'
import { useStudyTime } from './workspace'
import type { Workspace } from './workspace'

const skills = Object.keys(jlptSkills) as StudySkill[]
const nextPractice: Record<StudySkill, [string, string]> = {
  recall: ['/kham-pha', 'Ôn nghĩa và cách đọc của các từ đã nhầm.'],
  grammar: ['/hoc', 'Ôn cấu trúc của câu sai rồi làm lại bài ngữ pháp.'],
  reading: ['/hoc/ky-nang', 'Đọc lại đoạn mẫu, gạch điều kiện và mốc thời gian.'],
  listening: ['/hoc/ky-nang', 'Nghe lại với bản chép lời rồi thử nghe không nhìn chữ.'],
}

export function JLPTScreen({ workspace }: { workspace: Workspace }) {
  const [level, setLevel] = useState<Level>('N5')
  const [mode, setMode] = useState<JLPTMode>('mini')
  const [skill, setSkill] = useState<StudySkill>('recall')
  const [session, setSession] = useState<SessionIdentity>()
  const [answers, setAnswers] = useState<(number | null)[]>([])
  const [selected, setSelected] = useState<number>()
  const [reviewing, setReviewing] = useState(false)
  const [audioError, setAudioError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const questions = jlptQuestions(level, mode, skill)
  const index = answers.length - Number(reviewing)
  const question = questions[index]
  const finished = Boolean(session && !question)
  useStudyTime(session && !finished ? session : undefined, workspace.apply)
  useEffect(() => { if (session) heading.current?.focus() }, [session, index])
  useEffect(() => () => window.speechSynthesis?.cancel(), [])

  async function advance(answer: number | null) {
    if (!session || !question || saving) return
    setSaving(true)
    setSaveError('')
    try {
      await workspace.update((state) => ({ ...state, evaluation: logAttempt(state.evaluation, session, {
        eventId: session.id + '/' + question.id, occurredAt: new Date().toISOString(),
        outcome: answer === null ? 'skipped' : answer === question.correct ? 'correct_independent' : 'incorrect',
        mode: 'recognition',
      }, question.skill) }))
      window.speechSynthesis?.cancel()
      setAnswers([...answers, answer])
      setSelected(undefined)
      setAudioError('')
      setReviewing(mode === 'mini')
    } catch { setSaveError('Chưa lưu được câu trả lời. Hãy thử lại.') }
    finally { setSaving(false) }
  }

  const breakdown = skills.flatMap((key) => {
    const items = questions.map((item, i) => ({ item, answered: answers[i] })).filter(({ item }) => item.skill === key)
    return items.length ? [{ key, total: items.length, correct: items.filter(({ item, answered }) => item.correct === answered).length,
      skipped: items.filter(({ answered }) => answered === null).length }] : []
  })
  return <>
    <h1>Luyện đề JLPT</h1>
    <p>Đề mẫu tự soạn N5–N3 để luyện tập. Kết quả là số câu đúng trong đề mẫu, không quy đổi thành điểm JLPT chính thức.</p>
    {!session && <section className="panel fields" aria-label="Chọn đề">
      <label className="field">Cấp độ<select value={level} onChange={(event) => setLevel(event.target.value as Level)}>
        {levels.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label className="field">Chế độ<select value={mode} onChange={(event) => setMode(event.target.value as JLPTMode)}>
        {Object.entries(jlptModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {mode === 'skill' && <label className="field">Kỹ năng<select value={skill} onChange={(event) => setSkill(event.target.value as StudySkill)}>
        {skills.map((key) => <option key={key} value={key}>{jlptSkills[key]}</option>)}
      </select></label>}
      <p>{questions.length} câu · {mode === 'mini' ? 'Giải thích sau từng câu.' : 'Xem đáp án khi nộp hết bài.'}</p>
      <button className="primary" disabled={!workspace.ready} onClick={() => setSession({
        id: crypto.randomUUID(), title: 'JLPT ' + level + ' · ' + jlptModes[mode], kind: 'mock',
      })}>Bắt đầu</button>
    </section>}
    {session && question && <section className="panel fields" aria-labelledby="jlpt-question">
      <h2 ref={heading} id="jlpt-question" tabIndex={-1}>{question.section} · Câu {index + 1}/{questions.length}</h2>
      {question.passage && <p lang="ja">{question.passage}</p>}
      {question.audio && !reviewing && <>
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
            <input name="answer" type="radio" checked={selected === i} onChange={() => setSelected(i)} />{option}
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
      <p>{breakdown.reduce((sum, item) => sum + item.correct, 0)}/{questions.length} câu đúng</p>
      <ul>{breakdown.map(({ key, correct, total, skipped }) =>
        <li key={key}>{jlptSkills[key]} · {correct}/{total} đúng · {skipped} bỏ qua</li>)}</ul>
      <h3>Gợi ý ôn tiếp</h3>
      <ul>{breakdown.filter(({ correct, total }) => correct < total).map(({ key }) =>
        <li key={key}><Link to={nextPractice[key][0]}>{nextPractice[key][1]}</Link></li>)}</ul>
      {breakdown.every(({ correct, total }) => correct === total) && <p>Thử chế độ đầy đủ hoặc một cấp độ khác để kiểm tra thêm.</p>}
      <h3>Xem lại bài</h3>
      <ol>{questions.map((item, i) => <li key={item.id}>
        <p>{item.prompt} · {answers[i] === null ? 'Đã bỏ qua' : item.options[answers[i]!]}</p>
        <p>Đáp án đúng · {item.options[item.correct]}. {item.explanation}</p>
        {item.audio && <p lang="ja">{item.audio}</p>}
      </li>)}</ol>
      <button onClick={() => { setAnswers([]); setSession(undefined) }}>Chọn đề khác</button>
    </section>}
  </>
}
