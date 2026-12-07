import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import type { JournalEntry, ReviewEvent } from '@htn/contracts'
import { DEFAULT_SCHEDULER_ID, readSnapshot } from '@htn/contracts'
import { replayMemory } from '@htn/fsrs'
import { SyncStore } from './sync-store'
import { importGuest, syncOnce } from './sync'

const fixture = JSON.parse(readFileSync(new URL('../../../packages/contracts/fixtures/sync-v1.json', import.meta.url), 'utf8'))
const [first, second] = fixture.events as [ReviewEvent, ReviewEvent]
const ownerA = '10000000-0000-4000-8000-000000000001'
const ownerB = '10000000-0000-4000-8000-000000000002'
const syntheticToken = (sub: string, session = 'original') => `test.${Buffer.from(JSON.stringify({ sub, session })).toString('base64url')}.signature`

test('E12-01 opens P02 IndexedDB v1 and preserves the old outbox on an unsupported Pull', async () => {
  const name = crypto.randomUUID()
  const old = await openDB(name, 1, { upgrade(db) {
    db.createObjectStore('accounts')
    db.createObjectStore('session')
  } })
  const deviceId = '10000000-0000-4000-8000-000000000004'
  const archived = { deviceId, nextSequence: 3, pending: [{ event: second }],
    cursor: fixture.page.nextCursor, journal: fixture.page.changes }
  await old.put('accounts', archived, ownerA)
  await old.put('session', { ownerId: ownerA, sessionId: crypto.randomUUID() }, 'current')
  old.close()

  const store = await SyncStore.open(name)
  const session = await store.activate(ownerA)
  expect(await store.read(session)).toEqual(archived)
  const last = { ...fixture.page, fromCursor: archived.cursor, nextCursor: fixture.snapshot.cursor,
    changes: [fixture.snapshot.changes[1]], hasMore: false }
  await expect(store.applyPull(session, { ...last, schemaVersion: 99 })).rejects.toThrow('Invalid Pull page')
  await expect(store.applySnapshot(session, archived.cursor, { ...fixture.snapshot, schemaVersion: 99 }))
    .rejects.toThrow('Invalid snapshot')
  store.close()

  const reopened = await SyncStore.open(name)
  expect(await reopened.read(session)).toEqual(archived)
  expect(await reopened.batch(session)).toMatchObject({ deviceId, events: [second] })
  const other = await reopened.activate(ownerB)
  expect(await reopened.read(other)).toMatchObject({ pending: [], cursor: null, journal: [] })
  reopened.close()
})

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

test('E04-03 replay from a persisted B cursor matches full replay after Undo B', async () => {
  const [a, c, b] = [
    ['fixture-unit', '2026-01-01T12:00:00Z'],
    ['fixture-unit-v2', '2026-01-01T13:00:00Z'],
    ['fixture-unit', '2026-01-02T12:00:00Z'],
  ].map(([memoryUnitId, occurredAt], index): ReviewEvent => ({
    schemaVersion: 1, type: 'review.completed', eventId: crypto.randomUUID(),
    memoryUnitId, occurredAt, deviceSequence: index + 1, schedulerConfigId: DEFAULT_SCHEDULER_ID,
    contentVersion: 2, mode: 'recall', outcome: 'correct_independent', rating: 3,
  }))
  const deviceId = crypto.randomUUID()
  const changes: JournalEntry['change'][] = [
    ...[a, c, b].map((event) => ({ type: 'review.completed' as const, deviceId, event })),
    { type: 'review.invalidated', targetEventId: b.eventId, reason: 'undo' },
  ]
  const snapshot = readSnapshot({
    schemaVersion: 1, cursor: 'undo-b',
    changes: changes.map((change, index) => ({
      changeId: crypto.randomUUID(), cursor: ['a', 'c', 'b', 'undo-b'][index],
      previousCursor: [null, 'a', 'c', 'b'][index], change,
    })),
  })
  const prefix = snapshot.changes.slice(0, 3)
  const name = crypto.randomUUID()
  const store = await SyncStore.open(name)
  const session = await store.activate(ownerA)
  await store.applyPull(session, {
    schemaVersion: 1, fromCursor: null, nextCursor: 'b', hasMore: true, changes: prefix,
  })
  store.close()

  const reopened = await SyncStore.open(name)
  try {
    const checkpoint = await reopened.read(session)
    expect(checkpoint).toMatchObject({ cursor: 'b', journal: prefix, pending: [] })
    const previewAt = Date.parse('2026-01-10T12:00:00Z')
    const [onlyA, control] = (await replayMemory(prefix.slice(0, 2), [], previewAt)).units
    const [withB] = (await replayMemory(checkpoint.journal, [], previewAt)).units
    expect(withB.card).toMatchObject({ reps: 2, dueMs: 1767960000000 })
    await reopened.applyPull(session, {
      schemaVersion: 1, fromCursor: checkpoint.cursor, nextCursor: snapshot.cursor, hasMore: false,
      changes: snapshot.changes.slice(prefix.length),
    })
    const local = await reopened.read(session)
    expect(local).toMatchObject({ cursor: snapshot.cursor, journal: snapshot.changes, pending: [] })
    const resumed = await replayMemory(local.journal, [], previewAt)
    const full = await replayMemory(snapshot.changes, [], previewAt)
    expect(resumed).toEqual(full)
    const [target, unchanged] = resumed.units
    expect(target.card).toEqual(onlyA.card)
    expect(target.card).toMatchObject({ reps: 1, dueMs: 1767269400000 })
    expect(target.evidence).toEqual(onlyA.evidence)
    expect(target.history).toMatchObject([
      { eventId: a.eventId, applied: true, invalidated: null },
      { eventId: b.eventId, applied: false, invalidated: 'undo' },
    ])
    expect(unchanged).toEqual(control)
  } finally {
    reopened.close()
  }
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

test('preserves the queue across session expiry and account switch, then retries the original event', async () => {
  const store = await SyncStore.open(crypto.randomUUID())
  const sessionA = await store.activate(ownerA)
  await store.enqueue(sessionA, first)
  const batch = (await store.batch(sessionA))!
  const options = { apiOrigin: 'http://localhost:8787', accessToken: syntheticToken(ownerA) }
  const expired = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 401 }))
  expect(await syncOnce(store, sessionA, { ...options, fetcher: expired })).toBe(401)
  expect(JSON.parse(String(expired.mock.calls[0][1]?.body))).toMatchObject({ deviceId: batch.deviceId, events: batch.events })
  expect((await store.read(sessionA)).pending.map(({ event }) => event)).toEqual([first])
  await store.logout(sessionA)
  const sessionB = await store.activate(ownerB)
  const other = await store.read(sessionB)
  expect(other.pending).toEqual([])
  expect(other.journal).toEqual([])
  expect(other.cursor).toBeNull()
  await expect(store.applyAck(sessionA, batch, { accepted: [first.eventId], duplicates: [], rejected: [] })).rejects.toThrow()
  const reopened = await store.activate(ownerA)
  expect((await store.read(reopened)).pending.map(({ event }) => event)).toEqual([first])
  const retry = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ accepted: [], duplicates: [first.eventId], rejected: [] }))
    .mockResolvedValueOnce(Response.json({ ...fixture.page, hasMore: false }))
  expect(await syncOnce(store, reopened, { ...options, accessToken: syntheticToken(ownerA, 'renewed'), fetcher: retry })).toBe(200)
  expect(JSON.parse(String(retry.mock.calls[0][1]?.body))).toMatchObject({ deviceId: batch.deviceId, events: batch.events })
  const synced = await store.read(reopened)
  expect(synced.pending).toEqual([])
  expect(synced.cursor).toBe(fixture.page.nextCursor)
  store.close()
})

test.each(['push denied', 'empty pull', 'empty snapshot'] as const)(
  'revoked session preserves the local review and history: %s', async (scenario) => {
    const name = crypto.randomUUID()
    const store = await SyncStore.open(name)
    const session = await store.activate(ownerA)
    const event = { ...second, deviceSequence: (await store.read(session)).nextSequence }
    if (scenario !== 'empty pull') await store.applyPull(session, fixture.page)
    if (scenario === 'push denied') await store.enqueue(session, second)
    const before = await store.read(session)
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input))
      if (scenario === 'push denied') {
        expect(url.pathname).toBe('/api/v1/sync/push')
        return Response.json({ code: 'FORBIDDEN' }, { status: 403 })
      }
      if (scenario === 'empty snapshot' && url.pathname.endsWith('/pull')) {
        expect(url.searchParams.get('cursor')).toBe(before.cursor)
        return Response.json({ code: 'CURSOR_EXPIRED' }, { status: 410 })
      }
      // The next review is saved locally while the read request is in flight.
      await store.enqueue(session, second)
      if (scenario === 'empty snapshot') {
        expect(url.pathname).toBe('/api/v1/sync/snapshot')
        return Response.json({ schemaVersion: 1, changes: [], cursor: null })
      }
      expect(url.pathname).toBe('/api/v1/sync/pull')
      expect(url.searchParams.get('retained')).toBe('true')
      return Response.json({ schemaVersion: 1, changes: [], fromCursor: null, nextCursor: null, hasMore: false })
    })
    const result = syncOnce(store, session, { apiOrigin: 'http://localhost:8787',
      accessToken: syntheticToken(ownerA), fetcher })
    if (scenario === 'empty snapshot') await expect(result).rejects.toThrow()
    else expect(await result).toBe(scenario === 'push denied' ? 403 : 200)
    expect(fetcher).toHaveBeenCalledTimes(scenario === 'empty snapshot' ? 2 : 1)
    store.close()
    const reopened = await SyncStore.open(name)
    expect(await reopened.read(session)).toMatchObject({
      journal: before.journal, cursor: before.cursor, pending: [{ event }], deviceId: before.deviceId,
      nextSequence: event.deviceSequence + 1,
    })
    reopened.close()
  },
)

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
