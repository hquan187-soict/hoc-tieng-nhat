import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { useEffect, useState } from 'react'
import type { Outcome } from '@htn/content'
import type { Exercise } from '@htn/content'
import type { ReviewEvent } from '@htn/contracts'
import type { Level } from './curriculum-model'
import type { PlanSettings, PlanUsage } from './planner'
import { recordCourse } from './course-sync'
import type { CourseSync } from './course-sync'
import { logActive } from './evaluation'
import type { EvaluationSessions, SessionIdentity } from './evaluation'
import type { ResearchConsent } from './research'
import type { Deck } from './personal-deck'
import type { Notebook } from './notebook'
import type { StudyTask } from './calendar-model'

type ReviewDraft = Omit<ReviewEvent, 'deviceSequence' | 'schedulerConfigId'>
export type StudyResult = { outcome: Outcome; answer: string }
export type AnswerDraft = {
  id: string; answer: string; hint: number; romaji: boolean; order: number[]
  submission?: { event: ReviewDraft; result: StudyResult }
  saved?: StudyResult
}
export type StudyDraft = {
  id: string; title: string; version: number; questionIds: string[]
  exam: boolean; results: StudyResult[]; answer: AnswerDraft; touchedAt: number; scrollY?: number
  reviewPractice?: true
  planned?: true
}
export type EntryMark = { known?: boolean; tags?: string[]; deck?: string }
export const dashboardPanels = ['plan', 'drafts', 'progress'] as const
type Panel = typeof dashboardPanels[number]
export type WorkspaceState = {
  notebook?: Notebook
  decks?: Deck[]
  demoDraft?: { key: string; id: string; mode: string; skill: string; index: number }
  evaluation?: EvaluationSessions
  researchConsent?: ResearchConsent
  minutes: number
  level?: Level
  /** Chosen lesson, and the unfinished one to come back to. Shared with other devices like `marks[].known`. */
  lesson?: number
  heldLesson?: number
  courseSync?: CourseSync
  completedUnits?: Record<string, true>
  skippedUnits?: string[]
  plan?: PlanSettings
  planUsage?: PlanUsage
  studyTasks?: Record<string, StudyTask>
  panels: Panel[]
  drafts: Record<string, StudyDraft>
  activeMs: Record<string, number>
  filter: { query: string; kind: string; level: string }
  marks: Record<string, EntryMark>
  reviewItems: string[]
  note: string
  width: number
}
interface WorkspaceDatabase extends DBSchema {
  profiles: { key: string; value: WorkspaceState | null }
}
let database: ReturnType<typeof openDB<WorkspaceDatabase>> | undefined
function connect() {
  database ??= openDB<WorkspaceDatabase>('htn-web-workspace', 1, {
    upgrade(db) { db.createObjectStore('profiles') },
  }).catch((error) => { database = undefined; throw error })
  return database
}

export function emptyWorkspace(): WorkspaceState {
  return {
    minutes: 20, panels: [...dashboardPanels], drafts: {}, activeMs: {},
    filter: { query: '', kind: '', level: '' }, marks: {}, reviewItems: [], note: '', width: 64,
  }
}

export async function readWorkspace(scope: string) {
  return (await (await connect()).get('profiles', scope)) ?? emptyWorkspace()
}

export async function purgeWorkspace(scope: string) {
  const tx = (await connect()).transaction('profiles', 'readwrite', { durability: 'strict' })
  await Promise.all([tx.store.put(null, scope), tx.done])
}

export async function writeWorkspace(scope: string, change: (state: WorkspaceState) => WorkspaceState) {
  const tx = (await connect()).transaction('profiles', 'readwrite', { durability: 'strict' })
  const previous = await tx.store.get(scope)
  if (previous === null) {
    await tx.done
    throw new Error('Workspace deleted')
  }
  const prior = previous ?? emptyWorkspace()
  const state = recordCourse(prior, change(prior), Date.now())
  await Promise.all([tx.store.put(state, scope), tx.done])
  return state
}

export function useWorkspace(scope: string) {
  const [state, setState] = useState(emptyWorkspace)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    readWorkspace(scope).then((value) => {
      if (current) { setState(value); setReady(true) }
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [scope])
  async function update(change: (state: WorkspaceState) => WorkspaceState) {
    try {
      const next = await writeWorkspace(scope, change)
      setState(next)
      setReady(true)
      setFailed(false)
      return next
    } catch (error) {
      setFailed(true)
      throw error
    }
  }
  function apply(change: Parameters<typeof update>[0]) {
    void update(change).catch(() => {})
  }
  return { state, ready, failed, update, apply }
}

export type Workspace = ReturnType<typeof useWorkspace>

export function newAnswer(): AnswerDraft {
  return { id: crypto.randomUUID(), answer: '', hint: 0, romaji: false, order: [] }
}

export function newStudyDraft(questions: [Exercise, ...Exercise[]], exam: boolean, title: string): StudyDraft {
  return { id: crypto.randomUUID(), title, version: questions[0].version, exam,
    questionIds: questions.map((question) => question.revisionId), results: [], answer: newAnswer(), touchedAt: Date.now() }
}

export function updateDraft(state: WorkspaceState, draft: StudyDraft): WorkspaceState {
  return { ...state, drafts: { ...state.drafts, [draft.id]: draft } }
}

export function omitDraft(state: WorkspaceState, id: string) {
  const drafts = { ...state.drafts }
  delete drafts[id]
  return { ...state, drafts }
}

export function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

export function useStudyTime(session: SessionIdentity | undefined, update: Workspace['apply']) {
  useEffect(() => {
    if (!session) return
    const identity = session
    const active = () => !document.hidden && document.hasFocus()
    let lastInput = Date.now()
    let since = active() ? lastInput : undefined
    function flush() {
      const now = Date.now()
      if (since !== undefined) {
        const start = since
        const end = Math.min(now, lastInput + 60_000, start + 5_000)
        if (end > start) update((state) => {
          const split = new Date(start)
          split.setHours(24, 0, 0, 0)
          const boundary = split.getTime()
          const activeMs = { ...state.activeMs }
          function add(from: number, to: number) {
            const day = localDay(new Date(from))
            activeMs[day] = (activeMs[day] ?? 0) + to - from
          }
          add(start, Math.min(end, boundary))
          if (end > boundary) add(boundary, end)
          return { ...state, activeMs, evaluation: logActive(state.evaluation, identity, { start, end }) }
        })
      }
      since = active() ? now : undefined
    }
    function interact() {
      const now = Date.now()
      if (now - lastInput > 60_000 || since === undefined) flush()
      lastInput = now
    }
    const activity = ['pointerdown', 'keydown', 'input', 'wheel'] as const
    const timer = window.setInterval(flush, 4_000)
    for (const event of activity) window.addEventListener(event, interact, { passive: true })
    document.addEventListener('visibilitychange', flush)
    window.addEventListener('blur', flush)
    window.addEventListener('focus', interact)
    window.addEventListener('pagehide', flush)
    return () => {
      flush()
      window.clearInterval(timer)
      for (const event of activity) window.removeEventListener(event, interact)
      document.removeEventListener('visibilitychange', flush)
      window.removeEventListener('blur', flush)
      window.removeEventListener('focus', interact)
      window.removeEventListener('pagehide', flush)
    }
  }, [session?.id, session?.kind])
}

export function useDraftScroll(draft: StudyDraft | undefined, enabled: boolean, apply: Workspace['apply']) {
  useEffect(() => {
    if (!draft || !enabled) return
    let position = draft.scrollY ?? 0
    const frame = window.requestAnimationFrame(() => window.scrollTo(0, position))
    let timer: number | undefined
    function flush() {
      if (!draft || window.scrollY === position) return
      position = window.scrollY
      const scrollY = position
      apply((state) => {
        const current = state.drafts[draft.id]
        return current?.answer.id === draft.answer.id ? updateDraft(state, { ...current, scrollY }) : state
      })
    }
    function schedule() {
      window.clearTimeout(timer)
      timer = window.setTimeout(flush, 100)
    }
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('pagehide', flush)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      if (timer !== undefined) flush()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('pagehide', flush)
    }
  }, [draft?.id, draft?.answer.id, enabled])
}
