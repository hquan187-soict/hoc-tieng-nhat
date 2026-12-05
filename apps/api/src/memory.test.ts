import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const fixture = JSON.parse(readFileSync(new URL('../../../packages/fsrs/fixtures/replay.json', import.meta.url), 'utf8'))
const bindings = {
  APP_ENV: 'local' as const,
  PILOT_DAU_LIMIT: 15,
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'test-fixture-binding',
}
const headers = { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' }
afterEach(() => vi.unstubAllGlobals())

test('Worker replays the same snapshot as the clients and returns its cursor', async () => {
  const rpc = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(fixture.snapshot))
  vi.stubGlobal('fetch', rpc)
  const response = await app.request('/api/v1/sync/memory', { headers }, bindings)
  expect(response.status).toBe(200)
  const view = await response.json()
  expect(view.cursor).toBe(fixture.snapshot.cursor)
  expect(view.units[0].history.filter(({ applied }: { applied: boolean }) => applied)
    .map(({ eventId }: { eventId: string }) => eventId)).toEqual(fixture.expected['fixture-unit'].appliedIds)
  expect(view.units[0].card.dueMs).toBe(fixture.expected['fixture-unit'].dueMs)
})

test('rejects out-of-range config and preserves Undo and admin access errors', async () => {
  const rpc = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'NOT_LATEST_REVIEW' }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', rpc)
  const post = (path: string, body: object) => app.request('/api/v1/sync/memory/' + path,
    { method: 'POST', headers, body: JSON.stringify(body) }, bindings)
  const id = '64000000-0000-4000-8000-000000000001'
  expect((await post('config', { configId: id, retention: 0.699 })).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  expect((await post('undo', { eventId: id })).status).toBe(409)
  expect((await post('invalidate-question', { revisionId: 'bad-q-v1' })).status).toBe(403)
})
