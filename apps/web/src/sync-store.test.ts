import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import type { ReviewEvent } from '@htn/contracts'
import { readSnapshot } from '@htn/contracts'
import { replayMemory } from '@htn/fsrs'
import { SyncStore } from './sync-store'
import { importGuest, syncOnce } from './sync'

const fixture = JSON.parse(readFileSync(new URL('../../../packages/contracts/fixtures/sync-v1.json', import.meta.url), 'utf8'))
const [first, second] = fixture.events as [ReviewEvent, ReviewEvent]
const ownerA = '10000000-0000-4000-8000-000000000001'
const ownerB = '10000000-0000-4000-8000-000000000002'
const syntheticToken = (sub: string) => `test.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.signature`

test('restoring a submitted draft does not requeue a committed event', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const session = await store.activate(ownerA)
  await store.applyPull(session, fixture.page)
  expect(await store.enqueue(session, first, true)).toEqual(first)
  expect((await store.read(session)).pending).toHaveLength(0)
  store.close()
})

test('replays split product journal pages after IndexedDB reopens', async () => {
  const replay = JSON.parse(readFileSync(new URL('../../../packages/fsrs/fixtures/replay.json', import.meta.url), 'utf8'))
  const snapshot = readSnapshot(replay.snapshot)
  const name = crypto.randomUUID()
  const store = await SyncStore.open(name)
  const session = await store.activate(ownerA)
  const changes = snapshot.changes.slice(0, 7)
  const nextCursor = changes.at(-1)!.cursor
  await store.applyPull(session, { schemaVersion: 1, changes, fromCursor: null, nextCursor, hasMore: true })
  store.close()
  const reopened = await SyncStore.open(name)
  await reopened.applyPull(session, { schemaVersion: 1, changes: snapshot.changes.slice(7), fromCursor: nextCursor,
    nextCursor: snapshot.cursor, hasMore: false })
  const local = await reopened.read(session)
  const result = await replayMemory(local.journal)
  expect(local.cursor).toBe(snapshot.cursor)
  expect(result.units[0].card?.dueMs).toBe(replay.expected['fixture-unit'].dueMs)
  expect(result.units[0].history.filter(({ applied }) => applied).map(({ eventId }) => eventId))
    .toEqual(replay.expected['fixture-unit'].appliedIds)
  reopened.close()
})

test('reopens a durable queue, retries the exact event, and clears only an acknowledged ID', async () => {
  const name = crypto.randomUUID()
  let store = await SyncStore.open(name)
  const session = await store.activate(ownerA)
  await store.enqueue(session, first)
  await store.enqueue(session, second)
  const original = (await store.batch(session))!
  store.close()

  store = await SyncStore.open(name)
  const retry = (await store.batch(session))!
  expect(retry.events).toEqual(original.events)
  expect(retry.deviceId).toBe(original.deviceId)
  await expect(store.applyAck(session, retry, { accepted: [first.eventId] })).rejects.toThrow()
  expect((await store.read(session)).pending).toHaveLength(2)
  await store.applyAck(session, retry, fixture.ack)
  expect((await store.read(session)).pending).toEqual([{ event: second, rejection: 'CONFLICT' }])
  expect(await store.batch(session)).toBeNull()
  expect((await store.read(session)).cursor).toBeNull()
  store.close()
})

test('rejects late responses after logout and preserves the original account queue', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const sessionA = await store.activate(ownerA)
  await store.enqueue(sessionA, first)
  const batch = (await store.batch(sessionA))!
  await store.logout(sessionA)
  const sessionB = await store.activate(ownerB)
  expect((await store.read(sessionB)).pending).toEqual([])
  await expect(store.applyAck(sessionA, batch, { accepted: [first.eventId], duplicates: [], rejected: [] })).rejects.toThrow()
  const reopened = await store.activate(ownerA)
  expect((await store.read(reopened)).pending.map(({ event }) => event)).toEqual([first])
  store.close()
})

test('retryable failures and cursor recovery preserve the durable outbox', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const session = await store.activate(ownerA)
  await store.enqueue(session, first)
  const options = { apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerA) }
  const unavailable = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 429 }))
  expect(await syncOnce(store, session, { ...options, fetcher: unavailable })).toBe(429)
  expect((await store.read(session)).pending).toHaveLength(1)
  await store.applyPull(session, fixture.page)
  await expect(store.applyPull(session, fixture.page)).rejects.toThrow()
  await expect(store.applySnapshot(session, null, fixture.snapshot)).rejects.toThrow()
  await store.applySnapshot(session, fixture.page.nextCursor, fixture.snapshot)
  const data = await store.read(session)
  expect(data.cursor).toBe(fixture.snapshot.cursor)
  expect(data.journal).toHaveLength(2)
  expect(data.pending.map(({ event }) => event)).toEqual([first])
  store.close()
})

test('drains Pull pages and clears synced local history on logout', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const session = await store.activate(ownerA)
  const last = {
    ...fixture.page, fromCursor: fixture.page.nextCursor, nextCursor: fixture.snapshot.cursor,
    changes: [fixture.snapshot.changes[1]], hasMore: false,
  }
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(fixture.page))
    .mockResolvedValueOnce(Response.json(last))
  expect(await syncOnce(store, session, { apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerA), fetcher })).toBe(200)
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect((await store.read(session)).journal).toHaveLength(2)
  await store.logout(session)
  const resumed = await store.activate(ownerA)
  expect((await store.read(resumed)).journal).toEqual([])
  store.close()
})

test('resumes retained Pull after an oversized snapshot and preserves the rejected outbox event', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const session = await store.activate(ownerA)
  await store.applyPull(session, fixture.page)
  await store.enqueue(session, first)
  await store.enqueue(session, second)
  const last = {
    ...fixture.page, fromCursor: fixture.page.nextCursor, nextCursor: fixture.snapshot.cursor,
    changes: [fixture.snapshot.changes[1]], hasMore: false,
  }
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(fixture.ack))
    .mockResolvedValueOnce(Response.json({ code: 'CURSOR_EXPIRED' }, { status: 410 }))
    .mockResolvedValueOnce(Response.json({ code: 'SNAPSHOT_UNAVAILABLE' }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(last))
  expect(await syncOnce(store, session, { apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerA), fetcher })).toBe(200)
  expect(new URL(String(fetcher.mock.calls[3][0])).searchParams.get('retained')).toBe('true')
  const state = await store.read(session)
  expect(state.cursor).toBe(fixture.snapshot.cursor)
  expect(state.pending).toEqual([{ event: second, rejection: 'CONFLICT' }])
  store.close()
})

test('does not transmit cached reviews with a different account’s bearer session', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const session = await store.activate(ownerA)
  await store.enqueue(session, first)
  const fetcher = vi.fn<typeof fetch>()
  expect(await syncOnce(store, session, {
    apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerB), fetcher,
  })).toBe(401)
  expect(fetcher).not.toHaveBeenCalled()
  expect((await store.read(session)).pending).toHaveLength(1)
  store.close()
})

test('guest import survives a lost ACK and cannot be claimed by a second account', async () => {
  const name = crypto.randomUUID()
  const store = await SyncStore.open(name)
  const guest = await store.activateGuest()
  const original = await store.enqueue(guest, first)
  const session = await store.activate(ownerA)
  const options = { apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerA) }
  const lost = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('lost reply'))
  await expect(importGuest(store, session, { ...options, fetcher: lost })).rejects.toThrow('lost reply')
  const sent = JSON.parse(String(lost.mock.calls[0]?.[1]?.body))
  await store.logout(session)
  store.close()

  const reopened = await SyncStore.open(name)
  const other = await reopened.activate(ownerB)
  expect(await reopened.guestBatch(other)).toBeNull()
  const resumed = await reopened.activate(ownerA)
  const retry = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ accepted: [], duplicates: [original.eventId], rejected: [] }))
  expect(await importGuest(reopened, resumed, { ...options, fetcher: retry })).toBe(200)
  expect(JSON.parse(String(retry.mock.calls[0]?.[1]?.body))).toMatchObject({ deviceId: sent.deviceId, events: sent.events })
  expect(await reopened.guestBatch(resumed)).toBeNull()
  expect((await reopened.read(resumed)).pending).toEqual([])
  reopened.close()
})
