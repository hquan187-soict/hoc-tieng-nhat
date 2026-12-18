import { useEffect, useRef, useState } from 'react'
import { accountRequest, apiOrigin, clearLogin, hasSavedSession, resumeSession, startSession } from './auth'
import { replayMemory } from '@htn/fsrs'
import { DEFAULT_SCHEDULER_ID, isObject, isUuid } from '@htn/contracts'
import type { ReviewEvent } from '@htn/contracts'
import type { OwnerSession } from './auth'
import { importGuest, syncOnce } from './sync'
import { SyncStore } from './sync-store'
import type { SyncSession } from './sync-store'
import { purgeWorkspace } from './workspace'

export function useAccount() {
  const [restoring, setRestoring] = useState(hasSavedSession)
  useEffect(() => {
    if (!restoring) return
    void resumeSession().then(session => session && activate(session))
      .catch(() => setStatus('Chưa khôi phục được phiên. Hãy kiểm tra kết nối hoặc đăng nhập lại.'))
      .finally(() => setRestoring(false))
  }, [])
  const [owner, setOwner] = useState<OwnerSession>()
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState(false)
  const local = useRef<{ store: SyncStore; session: SyncSession } | undefined>(undefined)
  const guest = useRef<Promise<{ store: SyncStore; session: SyncSession }> | undefined>(undefined)
  const [cleanupOwner, setCleanupOwner] = useState<string>()
  const [deletionConfirmed, setDeletionConfirmed] = useState(false)
  const deletionChannel = useRef<BroadcastChannel>(undefined)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const channel = new BroadcastChannel('htn-account-deletion')
    deletionChannel.current = channel
    channel.onmessage = (event) => {
      if (isUuid(event.data)) forgetSession(event.data)
    }
    return () => { deletionChannel.current = undefined; channel.close() }
  }, [])

  function forgetSession(id: string) {
    if (local.current?.session.ownerId === id) {
      clearLogin()
      local.current.store.close()
      local.current = undefined
      setRetry(false)
    }
    setOwner((current) => current?.ownerId === id ? undefined : current)
  }

  async function eraseLocal(id: string) {
    const store = await SyncStore.open()
    try { await Promise.all([store.purgeOwner(id), purgeWorkspace(id)]) }
    finally { store.close() }
    setCleanupOwner(undefined)
    deletionChannel.current?.postMessage(id)
  }

  async function confirmDeletion(password?: string) {
    const current = owner
    if (!current) throw new Error('No active account')
    const response = await accountRequest('auth/delete', current, { confirmed: true, password })
    if (!isObject(response) || response.requested !== true) throw new Error('Request not accepted')
    setCleanupOwner(current.ownerId)
    setDeletionConfirmed(true)
    forgetSession(current.ownerId)
    await eraseLocal(current.ownerId).catch(() => {})
  }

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
      if (code === 401) clearLogin(session)
      if (code !== 200) throw new Error('Guest import did not complete')
      setRetry(false)
    } catch {
      setRetry(true)
      setStatus('Chưa nhập xong dữ liệu khách. Lượt chưa xác nhận vẫn được giữ trên máy.')
    }
  }

  async function signIn(email: string, password: string, remember = true) {
    await run(async () => {
      let session: OwnerSession
      try {
        session = startSession(await accountRequest('auth/login', undefined, { email, password }), remember)
        session.email ??= email
      } catch {
        setStatus('Đăng nhập chưa thành công. Kiểm tra thông tin và kết nối rồi thử lại.')
        return
      }
      if (session.access === 'needs_mfa') {
        setOwner(session)
        return
      }
      try {
        await activate(session)
      } catch {
        setStatus('Không mở được kho dữ liệu trên máy. Đăng xuất rồi thử lại.')
      }
    })
  }

  async function activate(session: OwnerSession) {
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
    setDeletionConfirmed(false)
    setOwner(session)
    await importFor(session)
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
      clearLogin()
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
    restoring, owner, status, pending, retry, signIn, signOut, activate, confirmDeletion,
    cleanupNeeded: Boolean(cleanupOwner), deletionConfirmed,
    retryDeletionCleanup: () => cleanupOwner ? eraseLocal(cleanupOwner) : Promise.resolve(),
    syncNow: () => run(async () => {
      if (!owner || !local.current) return
      try {
        const { store, session } = local.current
        const code = await syncOnce(store, session, { accessToken: owner.accessToken, apiOrigin: apiOrigin() })
        if (code === 401) clearLogin(owner)
        window.dispatchEvent(new Event('htn-progress'))
        setStatus(code === 200 ? 'Đã cập nhật lịch sử.' : 'Chưa đồng bộ được. Hãy kiểm tra phiên đăng nhập.')
      } catch { setStatus('Chưa đồng bộ được. Lượt học vẫn được giữ trên máy.') }
    }),
    async localReviews() {
      const target = await exerciseStore()
      return target.store.read(target.session)
    },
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
      if (status === 401 && owner) clearLogin(owner)
      if (refresh) window.dispatchEvent(new Event('htn-progress'))
      const { journal, pending: queued } = await target.store.read(target.session)
      const memory = await replayMemory(journal, queued.filter(({ rejection }) => !rejection).map(({ event }) => event), Date.now())
      return { memory, status }
    },
  }
}
