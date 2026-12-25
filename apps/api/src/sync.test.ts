import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const fixture = JSON.parse(readFileSync(new URL('../../../packages/contracts/fixtures/sync-v1.json', import.meta.url), 'utf8'))
const headers = { Authorization: 'Bearer test-session', 'Content-Type': 'application/json' }
const bindings = {
  APP_ENV: 'local' as const,
  PILOT_DAU_LIMIT: 15,
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'test-publishable-binding',
}
const request = {
  deviceId: '00000000-0000-4000-8000-000000000005',
  batchId: '00000000-0000-4000-8000-000000000007',
  events: fixture.events,
}
const push = '/api/v1/sync/push'
const pull = '/api/v1/sync/pull'
afterEach(() => vi.unstubAllGlobals())

test('rejects unauthenticated calls, duplicate IDs and oversized requests without reaching the database', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request(pull, undefined, bindings)).status).toBe(401)
  const repeated = { ...request, events: [fixture.events[0], fixture.events[0]] }
  expect((await app.request(push, { method: 'POST', headers, body: JSON.stringify(repeated) }, bindings)).status).toBe(400)
  const oversized = JSON.stringify({ ...request, events: [{ ...fixture.events[0], memoryUnitId: 'a'.repeat(65_536) }] })
  expect((await app.request(push, { method: 'POST', headers, body: oversized }, bindings)).status).toBe(413)
  expect(fetcher).not.toHaveBeenCalled()
})

test('returns the committed result from the database and does not accept a supplied owner', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(fixture.ack))
  vi.stubGlobal('fetch', fetcher)
  const response = await app.request(push, { method: 'POST', headers, body: JSON.stringify(request) }, bindings)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual(fixture.ack)
  expect(fetcher.mock.calls[0]?.[0]).toBe('http://127.0.0.1:54321/rest/v1/rpc/htn_sync_push')
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
    p_device_id: request.deviceId, p_batch_id: request.batchId, p_events: request.events,
  })
  expect((await app.request(push, { method: 'POST', headers, body: JSON.stringify({ ...request, ownerId: request.deviceId }) }, bindings)).status).toBe(400)
})

test('maps cursor expiry and rate limits without exposing the upstream error', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'CURSOR_EXPIRED' }))
    .mockResolvedValueOnce(new Response('upstream detail', { status: 429, headers: { 'Retry-After': '10' } }))
  vi.stubGlobal('fetch', fetcher)
  const expired = await app.request(`${pull}?cursor=${request.deviceId}`, { headers }, bindings)
  expect(expired.status).toBe(410)
  expect(await expired.json()).toEqual({ code: 'CURSOR_EXPIRED' })
  const limited = await app.request(pull, { headers }, bindings)
  expect(limited.status).toBe(429)
  expect(limited.headers.get('Retry-After')).toBe('10')
  expect(await limited.json()).toEqual({ code: 'QUOTA' })
})

test('requests the retained page with the same cursor for recovery', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(fixture.page))
  vi.stubGlobal('fetch', fetcher)
  const response = await app.request(`${pull}?cursor=${request.deviceId}&retained=true`, { headers }, bindings)
  expect(response.status).toBe(200)
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({
    p_cursor: request.deviceId, p_snapshot: false, p_retained: true,
  })
})

test('notebook exchange is authenticated and passes only a cursor and operations', async () => {
  const path = '/api/v1/sync/notebook'
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ cursor: 0, operations: [] }))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request(path, { method: 'POST' }, bindings)).status).toBe(401)
  const send = (body: object) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, bindings)
  expect((await send({ cursor: 0, operations: [], ownerId: 'other' })).status).toBe(400)
  expect((await send({ cursor: -1, operations: [] })).status).toBe(400)
  expect(fetcher).not.toHaveBeenCalled()
  const reply = await send({ cursor: 0, operations: [] })
  expect(reply.status).toBe(200)
  expect(reply.headers.get('Cache-Control')).toBe('no-store')
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ p_cursor: 0, p_operations: [] })
})

test('course exchange is authenticated and passes only a cursor and changes', async () => {
  const path = '/api/v1/sync/course'
  const reply = { cursor: 0, more: false, changes: [] }
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(reply))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request(path, { method: 'POST' }, bindings)).status).toBe(401)
  const send = (body: object) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, bindings)
  const change = { key: 'known:n5-a', value: true, at: 1 }
  for (const bad of [{ cursor: 0, changes: [], ownerId: 'other' }, { cursor: -1, changes: [] }, { cursor: 0, changes: {} },
    { cursor: 0, changes: Array.from({ length: 201 }, () => change) }]) expect((await send(bad)).status).toBe(400)
  expect((await send({ cursor: 0, changes: [{ ...change, key: 'a'.repeat(65_536) }] })).status).toBe(413)
  expect(fetcher).not.toHaveBeenCalled()
  const response = await send({ cursor: 0, changes: [change] })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual(reply)
  expect(fetcher.mock.calls[0]?.[0]).toBe('http://127.0.0.1:54321/rest/v1/rpc/htn_course_exchange')
  expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual({ p_cursor: 0, p_changes: [change] })
})
