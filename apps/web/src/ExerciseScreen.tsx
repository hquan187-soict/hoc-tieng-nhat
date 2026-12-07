import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { exerciseLabels, exerciseMode, exercises, grade, isNearAnswer, kanaFromRomaji, outcomeLabels, reviewRating, findContent } from '@htn/content'
import type { ContentPack, Exercise, Outcome } from '@htn/content'
import type { ReviewEvent } from '@htn/contracts'
import { loadPack } from './content'
import { localDay, newAnswer, newStudyDraft, omitDraft, updateDraft, useDraftScroll, useStudyTime } from './workspace'
import type { AnswerDraft, StudyResult, Workspace } from './workspace'
import type { useAccount } from './use-account'

type Account = ReturnType<typeof useAccount>
type Result = { question: Exercise; outcome: Outcome; answer: string }
type Draft = Parameters<Account['recordExercise']>[0]
type History = Awaited<ReturnType<Account['exerciseHistory']>>
const limit = 500

function Feedback({ question, outcome, answer }: Result) {
  return <div className="exercise-feedback">
    <strong>{outcomeLabels[outcome]}</strong>
    {answer && <p>Câu trả lời của bạn <bdi>{answer}</bdi></p>}
    <p>Đáp án đã duyệt <bdi lang={question.kind === 'jp-vn' || question.kind === 'listening' ? 'vi' : 'ja'}>
      {question.answers.join(' / ')}
    </bdi></p>
    <p>{question.explanation}</p>
  </div>
}

export function ExerciseScreen({ account, workspace, online }: { account: Account; workspace: Workspace; online: boolean }) {
  const [params, setParams] = useSearchParams()
  const { state } = workspace
  const draftId = params.get('nhap') ?? ''
  const activeDraft = state.drafts[draftId]
  const { key: locationKey } = useLocation()
  const practiceKey = activeDraft?.reviewPractice ? locationKey : undefined
  const [archive, setArchive] = useState<ContentPack>()
  const [archiveError, setArchiveError] = useState(false)
  const starting = useRef(false)
  const [pack, setPack] = useState<ContentPack>()
  const [checkedPracticeKey, setCheckedPracticeKey] = useState<string>()
  const [status, setStatus] = useState('Đang tải bài tập…')
  const [history, setHistory] = useState<History>([])
  const [reviewed, setReviewed] = useState<{ event: ReviewEvent; question?: Exercise; invalidated: boolean }>()
  const [refresh, setRefresh] = useState(0)
  const [kind, setKind] = useState('')
  const [count, setCount] = useState(0)
  useEffect(() => {
    let current = true
    setCheckedPracticeKey(undefined)
    setStatus('Đang tải bài tập…')
    if (online) loadPack().then((value) => {
      if (!current) return
      setPack(value)
      setCheckedPracticeKey(practiceKey)
      setStatus(value && exercises(value).length ? '' : 'Chưa có câu hỏi được phát hành.')
    }, () => { if (current) setStatus('Chưa tải được bài tập. Thử lại khi có kết nối.') })
    return () => { current = false }
  }, [account.owner?.ownerId, refresh, online, practiceKey])
  useEffect(() => {
    if (activeDraft && activeDraft.results.length < activeDraft.questionIds.length) return
    let current = true
    account.pendingReviews().then((value) => { if (current) setCount(value) }, () => {})
    account.exerciseHistory().then((rows) => { if (current) setHistory(rows) }, () => {})
    return () => { current = false }
  }, [account.owner?.ownerId, activeDraft?.id, activeDraft?.results.length, refresh])

  const bank = pack ? exercises(pack) : []
  const kinds = [...new Set(bank.map((question) => question.kind))]
  const version = activeDraft?.version
  useEffect(() => {
    if (!version || !online || version === pack?.version) return
    let current = true
    setArchiveError(false)
    loadPack(version).then((value) => {
      if (current) { setArchive(value); setArchiveError(!value) }
    }, () => { if (current) setArchiveError(true) })
    return () => { current = false }
  }, [version, online, pack?.version, refresh])
  const source = version === pack?.version ? pack : version === archive?.version ? archive : undefined
  const catalog = source ? exercises(source, true) : []
  const ordered = activeDraft?.questionIds.map((id) => catalog.find((question) => question.revisionId === id)) ?? []
  const invalidRevisions = new Set(source?.invalidQuestionRevisions ?? [])
  for (const { event, invalidatedReason } of history) {
    if (invalidatedReason === 'content_error' && event.questionRevisionId) invalidRevisions.add(event.questionRevisionId)
  }
  const scoredResults = activeDraft?.results.filter((_, index) => !invalidRevisions.has(activeDraft.questionIds[index]))
  const active = activeDraft && ordered[activeDraft.results.length]
  const waitingForCatalog = practiceKey !== undefined && checkedPracticeKey !== practiceKey
  const practiceBlock = activeDraft?.reviewPractice && active && (
    invalidRevisions.has(active.revisionId) || pack?.invalidQuestionRevisions?.includes(active.revisionId)
      ? 'Câu luyện lại đã vô hiệu.'
      : !bank.some((question) => question.id === active.id && question.unitId === active.unitId)
        ? 'Câu luyện lại không còn trong bộ bài hiện tại.'
        : ''
  )
  const canStudy = Boolean(active && !waitingForCatalog && !practiceBlock && online)
  useStudyTime(canStudy && workspace.ready, workspace.apply)
  useDraftScroll(activeDraft, canStudy, workspace.apply)

  async function start(questions: Exercise[], exam: boolean, title: string) {
    const [first, ...rest] = questions
    if (starting.current || !online || !workspace.ready || !first) return
    starting.current = true
    const next = newStudyDraft([first, ...rest], exam, title)
    try {
      await workspace.update((prior) => updateDraft(prior, next))
      setParams({ nhap: next.id }, { replace: params.has('ke-hoach') || params.has('da-chon') })
    } catch { /* Workspace status exposes the failed local write. */ }
    finally { starting.current = false }
  }

  useEffect(() => {
    if (!online || !workspace.ready || !pack || !bank.length || activeDraft || starting.current) return
    if (params.has('da-chon')) {
      const targets = new Set(pack.entries.filter((entry) => state.reviewItems.includes(entry.id))
        .flatMap((entry) => entry.senses.map((sense) => sense.unitId)))
      void start(bank.filter((question) => targets.has(question.unitId)), false, 'Ôn mục đã chọn')
    } else if (params.has('ke-hoach')) {
      let current = true
      const now = Date.now()
      account.memory().then(({ memory }) => {
        if (!current) return
        const due = new Set(memory.units.filter((unit) => unit.card && unit.card.dueMs <= now).map((unit) => unit.memoryUnitId))
        const byDue = [...bank].sort((left, right) =>
          Number(due.has(right.unitId) && exerciseMode(right) === 'recall') -
          Number(due.has(left.unitId) && exerciseMode(left) === 'recall'))
        const elapsed = Math.floor((state.activeMs[localDay()] ?? 0) / 60_000)
        void start(byDue.slice(0, Math.max(1, state.minutes - elapsed)), false, 'Kế hoạch hôm nay')
      }, () => { if (current) void start(bank.slice(0, state.minutes), false, 'Kế hoạch hôm nay') })
      return () => { current = false }
    }
  }, [pack, activeDraft?.id, online, workspace.ready, params, state.reviewItems, state.minutes, state.activeMs])

  async function persistAnswer(answer: AnswerDraft, completed?: StudyResult) {
    if (!activeDraft) return
    const touchedAt = Date.now()
    await workspace.update((prior) => {
      const current = prior.drafts[activeDraft.id]
      if (!current || current.answer.id !== answer.id) throw new Error('Bản nháp đã thay đổi')
      return updateDraft(prior, completed
        ? { ...current, results: [...current.results, completed], answer: newAnswer(), scrollY: 0, touchedAt }
        : { ...current, answer, touchedAt })
    })
  }
  const openReview = useRef(0)
  async function review(row: History[number]) {
    const request = ++openReview.current
    setReviewed(undefined)
    const { event } = row
    try {
      const source = pack?.version === event.contentVersion ? pack : await loadPack(event.contentVersion)
      const question = source && exercises(source, true).find((item) => item.revisionId === event.questionRevisionId)
      if (request === openReview.current) setReviewed({ event, question,
        invalidated: row.invalidated || Boolean(question && source?.invalidQuestionRevisions?.includes(question.revisionId)) })
    } catch {
      if (request === openReview.current) setReviewed({ event, invalidated: row.invalidated })
    }
  }

  async function closeAttempt() {
    if (!activeDraft) return
    try {
      await workspace.update((prior) => omitDraft(prior, activeDraft.id))
      setParams({}, { replace: true })
      setRefresh((value) => value + 1)
    } catch { /* Workspace status exposes the failed local write. */ }
  }

  return <>
    <h1>Học</h1>
    {activeDraft ? <section className="panel exercise-panel">
      <header className="panel-heading">
        <h2>{activeDraft.exam ? 'Làm đề luyện' : activeDraft.title}</h2>
        <Link to="/hoc">Tạm dừng</Link>
      </header>
      {!online ? <p role="status">Cần kết nối để tiếp tục. Bản nháp đã lưu vẫn còn trên thiết bị.</p>
        : waitingForCatalog ? <p role="status">{status || 'Đang kiểm tra bộ bài hiện tại…'}</p>
        : practiceBlock ? <><p role="status">{practiceBlock} Hãy chọn đề xuất mới trong Ôn tập.</p>
          <Link to="/on-tap">Về Ôn tập</Link></>
        : active ? <>
          <p>Câu {activeDraft.results.length + 1} / {ordered.length} · Bản {active.version}</p>
          <QuestionScreen key={activeDraft.answer.id} question={active} exam={activeDraft.exam}
            initial={activeDraft.answer} pack={source!} workspace={workspace} record={account.recordExercise} persist={persistAnswer} />
        </> : activeDraft.results.length === activeDraft.questionIds.length ? <>
          <h3>Kết quả phiên</h3>
          <p>{Object.entries(outcomeLabels).map(([key, label]) =>
            `${label} ${scoredResults?.filter(({ outcome }) => outcome === key).length ?? 0}`).join(' · ')}</p>
          {activeDraft.results.map((result, index) => {
            const question = ordered[index]
            return question && <details key={question.revisionId}><summary>{question.prompt}{invalidRevisions.has(question.revisionId) && ' · Đã vô hiệu'}</summary>
              <Feedback {...result} question={question} /></details>
          })}
          <div className="actions"><button type="button" onClick={() => void closeAttempt()}>Về Bài tập</button>
            <Link to="/on-tap">Xem lịch sử ôn</Link></div>
        </> : <p role="status">{archiveError || source ? 'Chưa đọc được câu đã ghim. Bản nháp vẫn được giữ.' : 'Đang tải bản học liệu của phiên…'}</p>}
    </section> : <>
      <section className="panel exercise-panel">
        <h2>Bài tập</h2>
        {draftId && workspace.ready && <p role="status">
          Bản nháp này không thuộc phiên đang mở. {!account.owner && <Link to={`/ca-nhan?nhap=${encodeURIComponent(draftId)}`}>
            Đăng nhập để mở bản nháp của tài khoản
          </Link>}
        </p>}
        {online && status && <p role="status">{status}</p>}
        {online && bank.length > 0 && <p>Bản {pack!.version} · {bank.length} câu</p>}
        {online && bank.length > 0 && <label className="field knowledge-detail">Dạng câu luyện
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Tất cả dạng</option>
            {kinds.map((option) => <option key={option} value={option}>{exerciseLabels[option]}</option>)}
          </select>
        </label>}
        <div className="actions">
          {online && bank.length > 0 && <>
            <button className="primary" disabled={!workspace.ready} onClick={() => void start(
              kinds.some((value) => value === kind) ? bank.filter((question) => question.kind === kind) : bank, false,
              `Luyện tập${kind ? ' · ' + (exerciseLabels[kind as keyof typeof exerciseLabels] ?? kind) : ''}`,
            )}>Bắt đầu luyện</button>
            <button disabled={!workspace.ready} onClick={() => void start(bank, true, 'Làm đề luyện')}>Làm đề luyện</button>
          </>}
          <button disabled={!online} onClick={() => setRefresh((value) => value + 1)}>Tải lại học liệu</button>
        </div>
        {Object.values(state.drafts).sort((a, b) => b.touchedAt - a.touchedAt).map((draft) => (
          <p key={draft.id}><Link to={`/hoc?nhap=${draft.id}`}>Tiếp tục {draft.title}</Link> · Câu {Math.min(draft.results.length + 1, draft.questionIds.length)} / {draft.questionIds.length}</p>
        ))}
      </section>
      <section className="panel exercise-panel knowledge-detail">
        <h2>Lịch sử bài tập</h2>
        {count > 0 && <p>{count} lượt chờ đồng bộ</p>}
        {history.length === 0 && <p>Chưa có câu đã làm.</p>}
        <ul>{history.map((row) => <li key={row.event.eventId}>
          <button disabled={!online} onClick={() => void review(row)}>
            {outcomeLabels[row.event.outcome as Outcome] ?? row.event.outcome} · Bản {row.event.contentVersion}
            {row.invalidated && ' · Đã vô hiệu'}{row.status && ` · ${row.status}`}
          </button>
        </li>)}</ul>
        {online && reviewed && <article className="exercise-feedback">
          <h3>Xem lại câu đã làm</h3>
          <p>Bản {reviewed.event.contentVersion} · {reviewed.event.questionRevisionId}</p>
          {reviewed.invalidated && <p>Đã vô hiệu. Lượt này được giữ trong lịch sử và loại khỏi đánh giá.</p>}
          {reviewed.question ? <>
            <p>{reviewed.question.prompt}</p>
            <Feedback question={reviewed.question} outcome={reviewed.event.outcome as Outcome} answer="" />
          </> : <p>Chưa tải được câu hỏi đúng phiên bản.</p>}
        </article>}
      </section>
    </>}
  </>
}

function QuestionScreen({ question, exam, initial, pack, workspace, record, persist }: {
  question: Exercise; exam: boolean; initial: AnswerDraft; pack: ContentPack; workspace: Workspace
  record: Account['recordExercise']; persist: (answer: AnswerDraft, completed?: StudyResult) => Promise<void>
}) {
  const [form, setForm] = useState(initial)
  const [near, setNear] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [savedDraft, setSavedDraft] = useState(Boolean(initial.answer || initial.order.length || initial.hint))
  const [tools, setTools] = useState(false)
  const [lookup, setLookup] = useState('')
  const [revealedId, setRevealedId] = useState('')
  const [note, setNote] = useState(workspace.state.note)
  const composing = useRef(false)
  const compositionEnded = useRef(-Infinity)
  const saving = useRef(false)
  const opened = useRef(Date.now())
  const changeNumber = useRef(0)
  const { answer, hint, order, romaji, saved, submission } = form
  const selected = question.tokens ? order.map((index) => question.tokens![index]).join(' ') : answer
  const input = romaji ? kanaFromRomaji(selected) : selected
  const japanese = question.kind !== 'jp-vn'
  useEffect(() => {
    if (!question.audio) return
    const speaker = window.speechSynthesis
    speaker?.getVoices()
    return () => speaker?.cancel()
  }, [question.audio])

  function edit(change: Partial<AnswerDraft>, committed = true) {
    const next = { ...form, ...change }
    setForm(next)
    const version = ++changeNumber.current
    setSavedDraft(false)
    if (committed) void persist(next).then(() => {
      if (changeNumber.current === version) setSavedDraft(true)
    }, () => {})
  }

  async function save(outcome?: Outcome, skip = false) {
    if (composing.current || saving.current || saved || (!submission && !input.trim() && !skip)) return
    const calculated = grade(question, input, hint)
    const almost = calculated === 'incorrect' && !question.choices && !question.tokens && isNearAnswer(question, input)
    if (!submission && !outcome && !exam && almost) { setNear(true); return }
    const final = outcome ?? (exam && almost ? 'ungradable' : calculated)
    const result = { answer: skip ? '' : input, outcome: final }
    const event: Draft = {
      schemaVersion: 1, eventId: form.id, type: 'review.completed', memoryUnitId: question.unitId,
      contentVersion: question.version, questionRevisionId: question.revisionId, mode: exerciseMode(question),
      occurredAt: new Date().toISOString(), outcome: final, rating: reviewRating(question, final), hintLevel: hint,
      responseTimeMs: Math.min(2_147_483_647, Math.max(0, Date.now() - opened.current)),
    }
    const pending = { ...form, submission: submission ?? { result, event } }
    setForm(pending)
    saving.current = true
    setBusy(true)
    setStatus('')
    try {
      await persist(pending)
      await record(pending.submission.event)
      const updated = { ...pending, saved: pending.submission.result }
      await persist(updated, exam ? updated.saved : undefined)
      setNear(false)
      setForm(updated)
    } catch {
      setStatus('Chưa lưu được. Câu trả lời vẫn ở đây. Hãy thử lưu lại.')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  function listen() {
    const voice = window.speechSynthesis?.getVoices().find((item) => item.localService && /^ja(?:-|$)/i.test(item.lang))
    if (!voice) { setStatus('Thiết bị chưa có giọng tiếng Nhật ngoại tuyến.'); return }
    const audio = new SpeechSynthesisUtterance(question.audio)
    audio.voice = voice
    audio.lang = 'ja-JP'
    audio.onerror = () => setStatus('Chưa phát được âm thanh.')
    setStatus('')
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(audio)
  }

  if (saved) return <><p>{question.prompt}</p><Feedback {...saved} question={question} />
    <button type="button" className="primary" onClick={() => void persist(form, saved).catch(() => {})}>Tiếp tục</button></>

  const target = pack.entries.find((entry) => entry.senses.some((sense) => sense.unitId === question.unitId))
  const matches = lookup.trim() ? findContent(pack.entries, lookup).slice(0, 8) : target ? [target] : []
  const revealed = matches.find((entry) => entry.id === revealedId)
  return <div className={tools ? 'study-columns' : undefined}
    style={tools ? { gridTemplateColumns: `minmax(0, ${workspace.state.width}fr) minmax(0, ${100 - workspace.state.width}fr)` } : undefined}>
    <form className="fields" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <p>{question.prompt}</p>
      {question.audio && <div className="actions"><button type="button" onClick={listen}>Nghe tiếng Nhật</button>
        <button type="button" disabled={busy || Boolean(submission)} onClick={() => void save('ungradable', true)}>Bỏ qua câu nghe</button></div>}
      {question.choices ? <fieldset disabled={busy || Boolean(submission)}>
        <legend>Chọn câu trả lời</legend>
        {question.choices.map((item) => <label className="exercise-option" key={item}>
          <input type="radio" name="choice" checked={answer === item} onChange={() => edit({ answer: item })} />{item}
        </label>)}
      </fieldset> : question.tokens ? <div>
        <p aria-live="polite" lang="ja">{selected || '＿＿'}</p>
        <div className="actions">
          {question.tokens.map((token, index) => <button key={index} type="button" lang="ja"
            disabled={order.includes(index) || busy || Boolean(submission)} onClick={() => edit({ order: [...order, index] })}>{token}</button>)}
          <button type="button" disabled={!order.length || busy || Boolean(submission)}
            onClick={() => edit({ order: order.slice(0, -1) })}>Bỏ từ cuối</button>
        </div>
      </div> : <>
        <label className="field">{japanese ? 'Câu trả lời tiếng Nhật' : 'Câu trả lời tiếng Việt'}
          <input lang={japanese ? 'ja' : 'vi'} value={answer} maxLength={limit} readOnly={busy || Boolean(submission)}
            onChange={(event) => { edit({ answer: event.target.value }, !composing.current); setNear(false) }}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={(event) => {
              composing.current = false
              compositionEnded.current = performance.now()
              edit({ answer: event.currentTarget.value })
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing ||
                  event.keyCode === 229 || performance.now() - compositionEnded.current < 50)) event.preventDefault()
            }} />
        </label>
        {japanese && <label className="exercise-option"><input type="checkbox" checked={romaji}
          disabled={busy || Boolean(submission)} onChange={(event) => {
            edit({ romaji: event.target.checked }); setNear(false)
          }} />Đổi romaji sang kana</label>}
        {romaji && answer && <output lang="ja">{input}</output>}
      </>}
      {!exam && <div className="actions">
        <button type="button" disabled={hint >= 2 || busy || Boolean(submission)} onClick={() => edit({ hint: hint + 1 })}>
          {hint === 0 ? 'Mở gợi ý' : 'Xem gợi ý tiếp'}
        </button>
        <button type="button" aria-expanded={tools} aria-controls="study-tools" onClick={() => setTools(!tools)}>Công cụ học</button>
        {hint > 0 && hint <= 2 && <p>{question.hints[hint - 1]}</p>}
        {hint === 3 && <p>Đã xem đáp án hoặc tra cứu. Lượt đúng sẽ được ghi có trợ giúp.</p>}
      </div>}
      {near && !submission && <div role="status">
        <p>Câu gần với đáp án đã duyệt. Bạn có thể sửa câu trả lời hoặc xác nhận kết quả.</p>
        <div className="actions">
          <button type="button" onClick={() => void save('ungradable')}>Giữ biến thể, chưa chấm</button>
          <button type="button" onClick={() => void save('incorrect')}>Ghi là chưa đúng</button>
        </div>
      </div>}
      <div className="actions">
        <button className="primary" disabled={busy || (!submission && (!input.trim() || Boolean(question.tokens && order.length !== question.tokens.length)))}>
          {submission ? 'Thử lưu lại' : 'Nộp'}
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      {savedDraft && !submission && <p role="status">Đã lưu nháp trên thiết bị.</p>}
    </form>
    {tools && <aside id="study-tools" className="study-tools" aria-label="Công cụ học">
      <h3>Tra cứu</h3>
      <label className="inline-field desktop-width">Độ rộng phần câu hỏi
        <input type="range" min={40} max={70} step={2} value={workspace.state.width} onChange={(event) => {
          const width = Number(event.target.value)
          workspace.apply((prior) => ({ ...prior, width }))
        }} />
      </label>
      <label className="field">Tìm học liệu
        <input value={lookup} onChange={(event) => { setLookup(event.target.value); setRevealedId('') }} />
      </label>
      <ul>{matches.map((entry, index) => <li key={entry.id}>
        <button type="button" disabled={busy || Boolean(submission)} onClick={() => {
          edit({ hint: 3 }); setRevealedId(entry.id)
        }}>{entry === target ? 'Lật thẻ của câu này' : `Xem mục ${index + 1}`}</button>
      </li>)}</ul>
      {revealed && <div className="exercise-feedback"><strong lang="ja">{revealed.text}</strong>
        <p lang="ja">{revealed.readings.join('、')}</p><p>{revealed.senses.map((sense) => sense.meaning).join(' · ')}</p></div>}
      {lookup && matches.length === 0 && <p>Không tìm thấy học liệu phù hợp.</p>}
      <label className="field">Ghi chú học
        <textarea value={note} maxLength={10_000} onChange={(event) => {
          const value = event.target.value
          setNote(value)
          workspace.apply((prior) => ({ ...prior, note: value }))
        }} />
      </label>
    </aside>}
  </div>
}
