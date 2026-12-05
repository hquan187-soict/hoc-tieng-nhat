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

export async function syncOnce(store: SyncStore, session: SyncSession, options: SyncOptions) {
  // Prevent accidental submission of local reviews with another account's session.
  // Supabase still verifies the bearer token before authorizing any database access.
  if (!belongsToSession(options.accessToken, session)) return 401
  const fetcher = options.fetcher ?? fetch
  const send = (path: string, init: RequestInit = {}) => fetcher(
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

  const batch = await store.batch(session)
  if (batch) {
    const response = await send('push', { method: 'POST', body: JSON.stringify(batch) })
    if (!response.ok) return response.status
    await store.applyAck(session, batch, await response.json())
  }

  let cursor = (await store.read(session)).cursor
  for (;;) {
    const response = await send(cursor ? `pull?cursor=${encodeURIComponent(cursor)}` : 'pull')
    if (response.status === 410) {
      const error: unknown = await response.json()
      if (!isObject(error) || error.code !== 'CURSOR_EXPIRED') return response.status
      const snapshot = await send('snapshot')
      if (snapshot.ok) await store.applySnapshot(session, cursor, await snapshot.json())
      return snapshot.status
    }
    if (!response.ok) return response.status
    const page = readPullPage(await response.json())
    cursor = await store.applyPull(session, page)
    if (!page.hasMore) return response.status
  }
}
