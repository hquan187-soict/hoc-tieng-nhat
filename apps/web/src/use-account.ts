import { useRef, useState } from 'react'
import { accountRequest, apiOrigin, readSession } from './auth'
import { replayMemory } from '@htn/fsrs'
import { DEFAULT_SCHEDULER_ID } from '@htn/contracts'
import type { ReviewEvent } from '@htn/contracts'
import type { OwnerSession } from './auth'
import { importGuest, syncOnce } from './sync'
import { SyncStore } from './sync-store'
import type { SyncSession } from './sync-store'

export function useAccount() {
  const [owner, setOwner] = useState<OwnerSession>()
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState(false)
  const local = useRef<{ store: SyncStore; session: SyncSession } | undefined>(undefined)
  const guest = useRef<Promise<{ store: SyncStore; session: SyncSession }> | undefined>(undefined)

  async function exerciseStore() {
    if (owner) {
      if (!local.current || local.current.session.ownerId !== owner.ownerId.toLowerCase()) throw new Error('Inactive account')
      return local.current
    }
    guest.current ??= SyncStore.open().then(async (store) => {
      try { return { store, session: await store.activateGuest() } }
      catch (error) { store.close(); throw error }
    }).catch((error) => { guest.current = undefined; throw error })
    return guest.current
  }

  async function run(action: () => Promise<void>) {
    setPending(true)
    setStatus('')
    try { await action() } finally { setPending(false) }
  }

  async function importFor(session: OwnerSession) {
    const target = local.current
    if (!target) return
    try {
      const code = await importGuest(target.store, target.session, { accessToken: session.accessToken, apiOrigin: apiOrigin() })
      if (code !== 200) throw new Error('Guest import did not complete')
      setRetry(false)
    } catch {
      setRetry(true)
      setStatus('Chưa nhập xong dữ liệu khách. Lượt chưa xác nhận vẫn được giữ trên máy.')
    }
  }

  async function signIn(email: string, password: string) {
    await run(async () => {
      let session: OwnerSession
      try {
        session = readSession(await accountRequest('auth/login', undefined, { email, password }))
      } catch {
        setStatus('Đăng nhập chưa thành công. Kiểm tra thông tin và kết nối rồi thử lại.')
        return
      }
      try {
        const previousGuest = guest.current
        guest.current = undefined
        if (previousGuest) await previousGuest.then(({ store }) => store.close(), () => {})
        const store = await SyncStore.open()
        try {
          local.current = { store, session: await store.activate(session.ownerId) }
        } catch (error) {
          store.close()
          throw error
        }
        setOwner(session)
        await importFor(session)
      } catch {
        setStatus('Không mở được kho dữ liệu trên máy. Đăng xuất rồi thử lại.')
      }
    })
  }

  async function signOut() {
    if (!owner) return
    await run(async () => {
      const target = local.current
      if (target) {
        try {
          await target.store.logout(target.session)
        } catch {
          setStatus('Chưa khóa được dữ liệu trên máy. Thử đăng xuất lại.')
          return
        }
        target.store.close()
        local.current = undefined
      }
      setOwner(undefined)
      setRetry(false)
      try {
        await accountRequest('auth/logout', owner, {}, 'POST')
      } catch {
        setStatus('Đã thoát trên máy này. Máy chủ chưa xác nhận đăng xuất.')
      }
    })
  }

  return {
    owner, status, pending, retry, signIn, signOut, setOwner,
    retryImport: () => owner && run(() => importFor(owner)),
    async recordExercise(draft: Omit<ReviewEvent, 'deviceSequence' | 'schedulerConfigId'>) {
      const target = await exerciseStore()
      return target.store.enqueue(target.session, { ...draft, schedulerConfigId: DEFAULT_SCHEDULER_ID }, true)
    },
    async exerciseHistory() {
      const target = await exerciseStore()
      const { journal, pending } = await target.store.read(target.session)
      const invalidated = new Map<string, string>()
      const records = new Map(pending.map(({ event, rejection }) =>
        [event.eventId.toLowerCase(), { event, status: rejection ? 'Máy chủ từ chối' : 'Chờ đồng bộ' }]))
      for (const { change } of journal) {
        if (change.type === 'review.invalidated') invalidated.set(change.targetEventId.toLowerCase(), change.reason)
        if (change.type === 'review.completed') records.set(change.event.eventId.toLowerCase(), { event: change.event, status: '' })
      }
      return [...records].filter(([, { event }]) => event.questionRevisionId?.startsWith('p06-'))
        .sort(([, a], [, b]) => b.event.occurredAt.localeCompare(a.event.occurredAt))
        .map(([id, record]) => ({ ...record, invalidated: invalidated.has(id), invalidatedReason: invalidated.get(id) }))
    },
    async pendingReviews() {
      const target = await exerciseStore()
      return (await target.store.read(target.session)).pending.length
    },
    async memory(refresh = false) {
      const target = await exerciseStore()
      const status = owner && refresh ? await syncOnce(target.store, target.session, {
        accessToken: owner.accessToken, apiOrigin: apiOrigin(),
      }) : 200
      const { journal, pending: queued } = await target.store.read(target.session)
      const memory = await replayMemory(journal, queued.filter(({ rejection }) => !rejection).map(({ event }) => event), Date.now())
      return { memory, status }
    },
  }
}
