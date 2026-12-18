import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ALL_RATINGS, createScheduler, type RecallRating } from '@htn/fsrs'
import { recordingBlob } from './catalog'
import { loadPack } from './content'
import { Confetti, dailyStats, read } from './Daily'
import { speakJapanese } from './skills-speech'
import { swipeRating } from './swipe'
import type { useAccount } from './use-account'

type Account = ReturnType<typeof useAccount>
const labels = ['', 'Quên', 'Khó', 'Được', 'Dễ']
const colors = ['', '#ed5965', '#e49b29', '#39bc80', '#529aff']
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

async function session(account: Account, level: string, limit: number) {
  const [pack, { memory }] = await Promise.all([loadPack(account.owner), account.memory()])
  if (!pack) throw Error()
  const units = new Map(memory.units.map(unit => [unit.memoryUnitId, unit]))
  const now = new Date()
  const scheduler = await createScheduler(memory.config.retention, memory.config.weights)
  const card = scheduler.newCard({ now })
  const fresh = ALL_RATINGS.map(grade => ({ rating: grade, dueMs: scheduler.review({ card, grade, now }).card.dueAt.getTime() }))
  const sessionCards = pack.entries.filter(e => e.level === level).flatMap(entry => entry.senses.map(sense => {
    const unit = units.get(sense.unitId)
    return { entry, sense, release: 'release' in pack ? pack.release : undefined, version: pack.version, due: unit?.card?.dueMs ?? now.getTime(),
      preview: unit?.preview ?? fresh, start: now.getTime(), id: crypto.randomUUID() }
  }))
  return sessionCards.sort((a, b) => a.due - b.due).slice(0, limit)
}

function interval(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60000))
  return minutes < 60 ? minutes + ' phút' : minutes < 1440 ? Math.round(minutes / 60) + ' giờ' : Math.round(minutes / 1440) + ' ngày'
}

export function Flashcards({ account, level, limit }: { account: Account; level: string; limit: number }) {
  const [cards, setCards] = useState<Awaited<ReturnType<typeof session>>>()
  const [round, restart] = useState(0)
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
    session(account, level, limit).then(list => { if (live) setCards(list) },
      () => { if (live) notify('Chưa tải được thẻ. Kiểm tra kết nối.') })
    return () => { live = false }
  }, [round, level, limit, account.owner])

  const entry = current?.entry
  const grammar = entry?.kind === 'grammar'
  const example = grammar && entry.formation.endsWith('。') ? entry.formation : '「' + entry?.text + '」はどういう意味ですか。'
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

  if (!current || !entry) return <section className="panel deck">
    {ratings.length ? <><Confetti /><h1>Hoàn thành!</h1>
      <p>{ratings.length} thẻ · Nhớ {Math.round(100 * ratings.filter(r => r > 1).length / ratings.length)}%</p>
      <h2 key={streak}>🔥 {streak} ngày</h2>
      <button className="primary" onClick={() => { setCards(undefined); setRatings([]); restart(round + 1) }}>Ôn tiếp</button>
    </> : !message && <p>{cards ? 'Chưa có thẻ ' + level : 'Đang tải thẻ…'}</p>}
    <p role="status">{message}</p><Link to="/">Về Hôm nay</Link>
  </section>

  const { sense, preview } = current
  const combo = ratings.length - 1 - ratings.lastIndexOf(1)
  return <section className="deck">
    <header className="panel-heading"><Link to="/on-tap">Để sau</Link><b>Thẻ {ratings.length + 1} / {cards!.length}</b><span className="badge">⚡ {combo} combo</span></header>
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
        }}>🔊</button></header>
      <button aria-hidden={back} tabIndex={back ? -1 : 0} className="front" onClick={() => flip(true)}><strong lang="ja">{entry.text}</strong>
        <span>Lật thẻ</span></button>
      {back &&
        <div className="reverse">
          <ruby lang="ja">{entry.text}<rt>{entry.readings.join(' · ')}</rt></ruby>
          <h2>{sense.meaning}</h2>
          <div><strong lang="ja">{example}</strong>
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
