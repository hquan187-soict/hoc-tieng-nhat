import { isObject, readPullPage } from '@htn/contracts'
import type { SyncSession, SyncStore } from './sync-store'

type SyncOptions = { apiOrigin: string; accessToken: string; fetcher?: typeof fetch }

function belongsToSession(accessToken: string, session: SyncSession) {
  const parts = accessToken.split('.')
  if (parts.length !== 3 || parts.some((part) => !part)) return false
  try {
    const payload: unknown = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    return isObject(payload) && typeof payload.sub === 'string' && payload.sub.toLowerCase() === session.ownerId
  } catch {
    return false
  }
}

function transport(options: SyncOptions) {
  const fetcher = options.fetcher ?? fetch
  return (path: string, init: RequestInit = {}) => fetcher(
    new URL(`/api/v1/sync/${path}`, options.apiOrigin),
    {
      ...init,
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    },
  )
}

export async function importGuest(store: SyncStore, session: SyncSession, options: SyncOptions) {
  if (!belongsToSession(options.accessToken, session)) return 401
  const send = transport(options)
  let batch = await store.guestBatch(session)
  while (batch) {
    const response = await send('push', { method: 'POST', body: JSON.stringify(batch) })
    if (!response.ok) return response.status
    await store.applyGuestAck(session, batch, await response.json())
    batch = await store.guestBatch(session)
  }
  return 200
}

export async function syncOnce(store: SyncStore, session: SyncSession, options: SyncOptions) {
  // The local subject guard prevents sending one owner's outbox with another session.
  if (!belongsToSession(options.accessToken, session)) return 401
  const send = transport(options)

  const batch = await store.batch(session)
  if (batch) {
    const response = await send('push', { method: 'POST', body: JSON.stringify(batch) })
    if (!response.ok) return response.status
    await store.applyAck(session, batch, await response.json())
  }

  let cursor = (await store.read(session)).cursor
  let retained = !cursor
  for (;;) {
    const query = new URLSearchParams()
    if (cursor) query.set('cursor', cursor)
    if (retained) query.set('retained', 'true')
    const response = await send(`pull?${query}`)
    if (response.status === 410 && !retained) {
      const error: unknown = await response.json()
      if (!isObject(error) || error.code !== 'CURSOR_EXPIRED') return response.status
      const snapshot = await send('snapshot')
      if (snapshot.status === 503) {
        const unavailable: unknown = await snapshot.json()
        if (isObject(unavailable) && unavailable.code === 'SNAPSHOT_UNAVAILABLE') {
          retained = true
          continue
        }
      }
      if (snapshot.ok) await store.applySnapshot(session, cursor, await snapshot.json())
      return snapshot.status
    }
    if (!response.ok) return response.status
    const page = readPullPage(await response.json())
    cursor = await store.applyPull(session, page)
    if (!page.hasMore) return response.status
    retained = true
  }
}
