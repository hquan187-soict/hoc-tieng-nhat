import { useEffect, useMemo, useState } from 'react'
import { loadPack } from './content'
import type { Catalog } from './catalog'
import { currentLesson, heldLesson, readCourse, readExtras, readProgress } from './course'
import type { Lesson, Progress } from './course'
import type { useDaily } from './Daily'
import { threeDays } from './days'
import type { Days } from './days'
import type { OwnerSession } from './auth'
import type { Sources } from './mini-test'
import { defaultPlan } from './planner'
import type { useAccount } from './use-account'
import type { Workspace } from './workspace'

type Pack = NonNullable<Awaited<ReturnType<typeof loadPack>>>
export type Study = {
  status: 'guest' | 'loading' | 'offline' | 'failed' | 'empty' | 'ready'
  pack?: Pack
  course?: Lesson[]; progress: Progress; lesson?: Lesson; held?: Lesson; days?: Days
  /** What the lesson parts and the mini test draw on: words, clips, readings and pictures. */
  sources: Sources; release?: Catalog; owner?: OwnerSession
  retry(): void
}

/** Loads the study material once for the whole shell, which is remounted when the account changes. */
export function useStudy({ owner }: ReturnType<typeof useAccount>, workspace: Workspace,
  { memory, now }: ReturnType<typeof useDaily>, online: boolean): Study {
  const [pack, setPack] = useState<Pack | null>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!online || !owner || pack) return
    let current = true
    setFailed(false)
    loadPack(owner).then((value) => { if (current) setPack(value ?? null) },
      () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [online, owner, attempt])

  const { marks, lesson: chosen, heldLesson: held, plan } = workspace.state
  const newCap = (plan ?? defaultPlan).newCap
  const release = pack && 'release' in pack ? pack.release : undefined
  const course = useMemo(() => pack ? readCourse(release?.course, pack.entries) : undefined, [pack])
  const sources = useMemo((): Sources => ({ ...readExtras(release?.course),
    entries: new Map(pack?.entries.map((entry) => [entry.id, entry])),
    listening: new Map(release?.lessons.filter(({ kind }) => kind === 'listening').map((row) => [row.id, row])) }), [pack])
  const progress = useMemo(() => readProgress(pack?.entries ?? [], memory?.units ?? [], marks), [pack, memory, marks])
  const lesson = useMemo(() => course && currentLesson(course, progress, chosen), [course, progress, chosen])
  const days = useMemo(() => pack && course && memory
    ? threeDays({ course, entries: pack.entries, units: memory.units, progress, lesson, newCap, now }) : undefined,
  [pack, course, memory, progress, lesson, newCap, now])

  return {
    status: !owner ? 'guest'
      : pack === null ? 'empty'
        : !pack ? !online ? 'offline' : failed ? 'failed' : 'loading'
          : !memory || !workspace.ready && !workspace.failed ? 'loading' : 'ready',
    pack: pack ?? undefined, course, progress, lesson, days, sources, release, owner,
    held: course && heldLesson(course, progress, held, lesson?.n),
    retry: () => setAttempt((value) => value + 1),
  }
}
