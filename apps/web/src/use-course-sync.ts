import { useEffect, useRef } from 'react'
import { accountRequest } from './auth'
import type { OwnerSession } from './auth'
import { applyCourse, courseBatch, readCoursePage, seedCourse } from './course-sync'
import type { Workspace } from './workspace'

/** Shares the chosen lesson and known marks with the learner's other devices. Failures wait for the next try. */
export function useCourseSync(owner: OwnerSession | undefined, workspace: Workspace, online: boolean) {
  const running = useRef(false)
  const { courseSync } = workspace.state
  const waiting = Object.values(courseSync?.pending ?? {}).map(({ key, at }) => key + at).join()

  async function run() {
    if (running.current || !owner || !workspace.ready || !online) return
    running.current = true
    try {
      let state = await workspace.update(seedCourse)
      for (;;) {
        const { cursor, changes } = courseBatch(state)
        const page = readCoursePage(await accountRequest('sync/course', owner, { cursor, changes }))
        state = await workspace.update((prior) => applyCourse(prior, page, changes))
        if (!page.more && !courseBatch(state).changes.length) break
      }
    } catch { /* The choices stay queued on this device. */ }
    finally { running.current = false }
  }
  const latest = useRef(run)
  latest.current = run

  useEffect(() => { void latest.current() }, [owner, workspace.ready, online])
  useEffect(() => { if (waiting) void latest.current() }, [waiting])
  useEffect(() => {
    const shown = () => { if (document.visibilityState === 'visible') void latest.current() }
    document.addEventListener('visibilitychange', shown)
    return () => document.removeEventListener('visibilitychange', shown)
  }, [])
}
