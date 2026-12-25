import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ALL_RATINGS, createScheduler, type RecallRating } from '@htn/fsrs'
import { recordingBlob } from './catalog'
import { jumpTo, markLesson, pinLesson } from './course'
import type { Lesson } from './course'
import { pickCards } from './pick-cards'
import type { Pick } from './pick-cards'
import { Cat, Icon } from './art'
import { Ruby, Word } from './Ruby'
import type { Study } from './use-study'
import type { Workspace } from './workspace'
import { Confetti, dailyStats, read } from './Daily'
import { speakJapanese } from './skills-speech'
import { swipeRating } from './swipe'
import type { useAccount } from './use-account'

type Account = ReturnType<typeof useAccount>
const labels = ['', 'Quên', 'Khó', 'Được', 'Dễ']
const colors = ['', '#d8402f', '#ee7a22', '#6aa417', '#35a0d3']
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

async function session(account: Account, pack: NonNullable<Study['pack']>, workspace: Workspace, pick: Pick) {
  const { memory } = await account.memory()
  const units = new Map(memory.units.map(unit => [unit.memoryUnitId, unit]))
  const now = new Date()
  const scheduler = await createScheduler(memory.config.retention, memory.config.weights)
  const card = scheduler.newCard({ now })
  const fresh = ALL_RATINGS.map(grade => ({ rating: grade, dueMs: scheduler.review({ card, grade, now }).card.dueAt.getTime() }))
  return pickCards(pack.entries, memory.units, workspace.state.marks, pick, now).map(({ entry, sense }) => ({
    entry, sense, release: 'release' in pack ? pack.release : undefined, version: pack.version,
    preview: units.get(sense.unitId)?.preview ?? fresh, start: now.getTime(), id: crypto.randomUUID(),
  }))
}

function interval(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000))
  return minutes < 60 ? minutes + ' phút' : minutes < 1440 ? Math.round(minutes / 60) + ' giờ' : Math.round(minutes / 1440) + ' ngày'
}

/** The cards are chosen once when the session opens, so grading never changes what is still to come. */
export function Flashcards({ account, study, workspace, pick }: { account: Account; study: Study; workspace: Workspace; pick: Pick }) {
  const { key } = useLocation()
  const navigate = useNavigate()
  const [cards, setCards] = useState<Awaited<ReturnType<typeof session>>>()
  const [ratings, setRatings] = useState<number[]>([])
  const [back, flip] = useState(false)
  const [message, notify] = useState('')
  const [streak, setStreak] = useState(0)
  const [drag, move] = useState({ x: 0, y: 0 })
  const audio = useRef<HTMLAudioElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const busy = useRef(false)
  const face = useRef<HTMLDivElement>(null)
  const swipe = read('htn-rating') === 'swipe'
  const current = cards?.[ratings.length]
  const direction = swipeRating(drag.x, drag.y)
  useEffect(() => {
    let live = true
    if (pick.kind === 'check') workspace.apply(prior => pinLesson(prior, study.course, study.lesson))
    if (study.pack) session(account, study.pack, workspace, pick).then(list => { if (live) setCards(list) },
      () => { if (live) notify('Chưa mở được thẻ. Thử lại sau.') })
    return () => { live = false }
  }, [])

  const entry = current?.entry
  const grammar = entry?.kind === 'grammar'
  const example = grammar && entry.formation.endsWith('。') ? entry.formation : '「' + entry?.text + '」はどういう意味ですか。'
  const ruby = grammar ? study.sources.ruby[entry.id]?.replace(/[{}|]/g, '') : undefined
  const speech = !entry ? '' : back ? [entry.readings[0] || entry.text, example].join('。') : entry.text
  useEffect(() => {
    const player = audio.current
    const release = current?.release
    const track = release?.lessons.find(item => item.kind === 'listening' && item.content === speech)
    const controller = new AbortController()
    let url = ''
    if (player && account.owner && release && track) {
      recordingBlob(account.owner, release, track.id, controller.signal).then(blob => {
        if (!controller.signal.aborted) player.src = url = URL.createObjectURL(blob)
      }, () => {})
    }
    return () => {
      controller.abort()
      if (url) { player?.pause(); player?.removeAttribute('src'); URL.revokeObjectURL(url) }
      window.speechSynthesis?.cancel()
    }
  }, [current, speech, account.owner])

  async function rate(rating: RecallRating) {
    if (!current || !back || busy.current) return
    busy.current = true
    notify('')
    window.speechSynthesis?.cancel()
    try {
      await account.recordExercise({ schemaVersion: 1, type: 'review.completed', eventId: current.id,
        memoryUnitId: current.sense.unitId, mode: 'recall', contentVersion: current.version,
        occurredAt: new Date().toISOString(), outcome: rating === 1 ? 'incorrect' : 'correct_independent', rating })
      window.dispatchEvent(new Event('htn-progress'))
    } catch {
      notify('Chưa lưu được lượt ôn. Hãy thử lại.')
      move({ x: 0, y: 0 })
      busy.current = false
      return
    }
    navigator.vibrate?.(rating === 1 ? [40, 40, 40] : 30)
    const feedback = reduced() ? [{ opacity: 1 }, { opacity: 0 }] : rating === 1
      ? [0, -9, 9, -6, 6, 0].map(x => ({ translate: x + 'px' }))
      : [{ background: '#34c57866' }, { background: 'transparent' }]
    await face.current?.animate(feedback, 260).finished.catch(() => {})
    if (swipe && !reduced()) await face.current?.animate([
      { transform: 'translate(' + drag.x * 12 + 'px,' + drag.y * 12 + 'px)', opacity: 0 },
    ], 190).finished.catch(() => {})
    move({ x: 0, y: 0 })
    flip(false)
    setRatings([...ratings, rating])
    busy.current = false
    if (ratings.length + 1 === cards?.length) account.memory().then(({ memory }) =>
      setStreak(dailyStats(memory.units, new Date()).streak), () => notify('Chưa đọc được chuỗi ngày.'))
  }

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest('input,select,textarea,dialog,[contenteditable=true]')) return
      if (!current || e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return
      if (e.code === 'Space' && !back && !(e.target instanceof HTMLButtonElement && e.target.closest('.speaker'))) {
        e.preventDefault()
        flip(true)
      }
      if (!swipe && /^[1-4]$/.test(e.key)) void rate(Number(e.key) as RecallRating)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })

  if (!current || !entry) return !cards || !ratings.length
    ? <section className="panel deck">{cards && <Cat />}
      <p role="status">{message || (cards ? pick.kind === 'due' ? 'Hết thẻ đến hạn.' : pick.kind === 'items' ? 'Các mục này không còn trong học liệu.' : 'Bài này không còn mục mới.' : 'Đang tải thẻ…')}</p>
      {cards && <Next study={study} workspace={workspace} pick={pick} />}</section>
    : <section className="panel deck done"><Confetti /><Cat /><h1>Hoàn thành!</h1>
      <p>{ratings.length} thẻ · Nhớ {Math.round(100 * ratings.filter(r => r > 1).length / ratings.length)}%</p>
      <p key={streak}><Icon name="flame" /> <b>{streak} ngày</b> liên tiếp</p>
      {message && <p role="status">{message}</p>}
      {pick.kind === 'check' ? <CheckResult pick={pick} study={study} workspace={workspace}
        remembered={ratings.filter(r => r > 1).length} total={ratings.length} /> : <Next study={study} workspace={workspace} pick={pick} />}</section>

  const { sense, preview } = current
  const combo = ratings.length - 1 - ratings.lastIndexOf(1)
  return <section className="deck">
    <header className="panel-heading"><Link to="/on-tap" onClick={(event) => {
      if (key !== 'default') { event.preventDefault(); void navigate(-1) }
    }}>Để sau</Link><b>Thẻ {ratings.length + 1} / {cards!.length}</b><span className="badge"><Icon name="bolt" />{combo} liền</span></header>
    <progress value={ratings.length} max={cards!.length} />
    <div key={current.id} className="panel paper" ref={face}
      style={{ touchAction: swipe && back ? 'none' : 'auto', backgroundColor: direction ? colors[direction] + '44' : undefined,
        transform: reduced() ? undefined : 'translate(' + drag.x + 'px,' + drag.y + 'px) rotate(' + drag.x / 14 + 'deg)' }}
      onPointerDown={e => {
        if (!swipe || !back || busy.current || !e.isPrimary || (e.target as Element).closest('button')) return
        start.current = { x: e.clientX, y: e.clientY }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={e => {
        if (start.current && e.isPrimary) move({ x: e.clientX - start.current.x, y: e.clientY - start.current.y })
      }}
      onPointerCancel={() => { start.current = null; move({ x: 0, y: 0 }) }}
      onPointerUp={e => {
        if (!start.current || !e.isPrimary) return
        const rating = swipeRating(e.clientX - start.current.x, e.clientY - start.current.y)
        start.current = null
        if (rating) void rate(rating)
        else move({ x: 0, y: 0 })
      }}>
      <header className="panel-heading"><span className="badge">{entry.level}</span>
        <b>{direction ? labels[direction] : grammar ? 'Ngữ pháp' : entry.kind === 'kanji' ? 'Kanji' : 'Từ vựng'}</b>
        <audio ref={audio} />
        <button className="speaker" aria-label="Nghe tiếng Nhật" onClick={() => {
          const fail = () => notify('Chưa có giọng Nhật trên máy.')
          notify('')
          const speak = () => { if (!speakJapanese(speech, 1, fail)) fail() }
          if (audio.current?.src) void audio.current.play().catch(speak)
          else speak()
        }}><Icon name="speaker" /></button></header>
      <button aria-hidden={back} tabIndex={back ? -1 : 0} className="front" onClick={() => flip(true)}><strong><Word entry={entry} /></strong>
        <span>Lật thẻ</span></button>
      {back &&
        <div className="reverse">
          <ruby lang="ja">{entry.text}<rt>{entry.readings.join(' · ')}</rt></ruby>
          <h2>{sense.meaning}</h2>
          <div><strong>{ruby ? <Ruby text={ruby} level={entry.level} /> : <span lang="ja">{example}</span>}</strong>
            {example.startsWith('「') && <p>“{entry.text}” nghĩa là gì?</p>}</div>
        </div>}
    </div>
    {back && (swipe ? <p>← Quên · ↓ Khó · → Được · ↑ Dễ</p> :
      <div className="grades">{preview.map(({ rating, dueMs }) =>
        <button key={rating} style={{ borderBottom: '4px solid ' + colors[rating] }} onClick={() => void rate(rating)}>
          <b>{labels[rating]}</b><small>{interval(dueMs - current.start)}</small>
        </button>)}</div>)}
    {message && <p role="status">{message}</p>}
  </section>
}

/** One way forward after a session: more of this lesson, else the lesson the learner is on, else home. */
function Next({ study, workspace, pick }: { study: Study; workspace: Workspace; pick: Pick }) {
  const { lesson, progress, days, course } = study
  const open = 'lesson' in pick && pick.lesson.items.some(id => !progress.learned.has(id)) ? pick.lesson : lesson
  const waiting = !course || Boolean(days && days.today.review.total - days.today.review.done + days.today.again)
  return <div className="actions">
    {open && <StudyLesson target={open} study={study} workspace={workspace} className="primary">Học tiếp bài {open.n}</StudyLesson>}
    {pick.kind === 'due' && waiting && <Link className="button" replace to="/on-tap?the=15">Ôn tiếp</Link>}
    {pick.kind === 'items' && <Link className="button" to="/on-tap">Về Ôn tập</Link>}
    <Link className={open ? 'button' : 'primary'} to="/">Về trang chủ</Link>
  </div>
}

/** Opens a lesson session. Moving to another lesson is saved first, with the old place held. */
function StudyLesson({ target, study: { lesson, course, progress }, workspace, className, children }: {
  target: Lesson; study: Study; workspace: Workspace; className: string; children: ReactNode
}) {
  const navigate = useNavigate()
  const [state, setState] = useState<'ready' | 'saving' | 'failed'>('ready')
  const to = '/on-tap?bai=' + target.n
  if (target.n === lesson?.n) return <Link className={className} replace to={to}>{children}</Link>
  return <><button type="button" className={className} disabled={state === 'saving'} onClick={() => {
    setState('saving')
    workspace.update(prior => jumpTo(prior, course ?? [], progress, target.n))
      .then(() => navigate(to, { replace: true }), () => setState('failed'))
  }}>{children}</button>{state === 'failed' && <p role="status">Chưa lưu được. Bấm lại để thử.</p>}</>
}

function CheckResult({ pick, study, workspace, remembered, total }: {
  pick: Pick & { kind: 'check' }; study: Study; workspace: Workspace; remembered: number; total: number
}) {
  const { lesson } = pick
  const [state, setState] = useState<'asking' | 'saving' | 'failed' | 'saved'>('asking')
  const known = lesson.items.every(id => study.progress.learned.has(id))
  if (state === 'saved') return <><p role="status">Đã đánh dấu bài {lesson.n} là đã biết.</p><Next study={study} workspace={workspace} pick={pick} /></>
  if (known || remembered < total * .8) return <><p>Bạn nhớ {remembered}/{total}.</p><Next study={study} workspace={workspace} pick={pick} /></>
  return <><p><b>Bạn nhớ {remembered}/{total}. Đánh dấu cả bài {lesson.n} là đã biết?</b></p>
    <div className="actions">
      <button type="button" className="primary" disabled={state === 'saving'} onClick={() => {
        setState('saving')
        workspace.update(prior => markLesson(prior, lesson, true)).then(() => setState('saved'), () => setState('failed'))
      }}>Đánh dấu đã biết</button>
      <StudyLesson target={lesson} study={study} workspace={workspace} className="button">Để tôi học bài này</StudyLesson>
    </div>
    {state === 'failed' && <p role="status">Chưa lưu được. Bấm lại để thử.</p>}</>
}
