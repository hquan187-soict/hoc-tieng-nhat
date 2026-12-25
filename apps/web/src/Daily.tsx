import { useEffect, useState } from 'react'
import type { MemoryProjection } from '@htn/fsrs'
import type { useAccount } from './use-account'
import { localDay } from './workspace'

export function dailyStats(units: MemoryProjection['units'], now: Date) {
  const days = new Set<string>()
  const today = localDay(now)
  let done = 0
  let due = 0
  for (const unit of units) {
    if (unit.card && unit.card.dueMs <= now.getTime()) due++
    for (const row of unit.history) {
      if (row.invalidated || row.atMs === null || row.mode !== 'recall' || row.atMs > now.getTime()) continue
      const day = localDay(new Date(row.atMs))
      days.add(day)
      if (day === today) done++
    }
  }
  const cursor = new Date(now)
  let streak = 0
  if (!done) cursor.setDate(cursor.getDate() - 1)
  while (days.has(localDay(cursor))) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }
  return { due, done, streak, today }
}

export function read(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

export function DailyGoal() {
  return <label className="field">Mục tiêu ngày (thẻ)
    <input type="number" min="1" max="9999" defaultValue={read('htn-goal') || 20}
      onChange={({ currentTarget: input }) => {
        if (!input.validity.valid || !input.value) return
        try { localStorage.setItem('htn-goal', input.value) } catch { input.setCustomValidity('Không lưu được mục tiêu.'); input.reportValidity(); return }
        window.dispatchEvent(new Event('htn-progress'))
      }} onBlur={({ currentTarget }) => { currentTarget.value = read('htn-goal') || '20' }} />
  </label>
}

export function useDaily(account: ReturnType<typeof useAccount>, route: string) {
  const [now, setNow] = useState(() => new Date())
  const [memory, setMemory] = useState<MemoryProjection>()
  const [celebrate, show] = useState(false)
  useEffect(() => {
    let version = 0
    const update = () => {
      const request = ++version
      account.memory().then(({ memory }) => {
        if (version === request) { setMemory(memory); setNow(new Date()) }
      }, () => { /* Keep the last history that could be read. */ })
    }
    update()
    const timer = setInterval(() => setNow(new Date()), 30000)
    window.addEventListener('htn-progress', update)
    window.addEventListener('focus', update)
    return () => {
      version++
      clearInterval(timer)
      window.removeEventListener('htn-progress', update)
      window.removeEventListener('focus', update)
    }
  }, [route, account.owner])
  const stats = dailyStats(memory?.units ?? [], now)
  const goal = Number(read('htn-goal')) || 20
  const { done, today } = stats
  useEffect(() => {
    if (done < goal || read('htn-celebrated') === today) return
    try { localStorage.setItem('htn-celebrated', today) } catch { return }
    show(true)
  }, [done, today, goal])
  useEffect(() => {
    if (!celebrate) return
    const timer = setTimeout(() => show(false), 3400)
    return () => clearTimeout(timer)
  }, [celebrate])
  return { ...stats, goal, celebrate, now, memory }
}

export function Ring({ done, goal }: { done: number; goal: number }) {
  return <div className="ring">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="44" />
      <circle cx="50" cy="50" r="44" pathLength="100" strokeDasharray={Math.min(100, done / goal * 100) + ' 100'} />
    </svg>
    <strong>{done}/{goal}</strong>
  </div>
}

export function Confetti() {
  return <div className="confetti" aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <i key={i} />)}</div>
}
