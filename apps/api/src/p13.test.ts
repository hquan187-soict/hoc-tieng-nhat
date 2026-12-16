import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const env = {
  APP_ENV: 'local' as const, PILOT_DAU_LIMIT: 15,
  LOGIN_RATE_LIMIT: { limit: async () => ({ success: true }) },
  COMMUNITY_RATE_LIMIT: { limit: async () => ({ success: true }) },
  SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_PUBLISHABLE_KEY: 'public-fixture-binding',
}
const owner = '13000000-0000-4000-8000-000000000001'
const reauth = '13100000-0000-4000-8000-000000000002'
const form = { email: 'learner@example.invalid', password: 'synthetic-input' }
const rpc = 'http://127.0.0.1:54321/rest/v1/rpc/'
const headers = { Authorization: 'Bearer existing-fixture', 'Content-Type': 'application/json' }
function post(path: string, body: object, asOwner = true, bindings = env) {
  return app.request('/api/v1/' + path, {
    method: 'POST', headers: asOwner ? headers : { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, bindings)
}
afterEach(() => vi.unstubAllGlobals())

test.each(['local', 'staging'] as const)('registration stays closed in %s without contacting auth', async (APP_ENV) => {
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const response = await app.request('/api/v1/auth/register', { method: 'POST', body: JSON.stringify(form) }, { ...env, APP_ENV })
  expect(response.status).toBe(403)
  expect(await response.json()).toEqual({ code: 'REGISTRATION_CLOSED' })
  expect(fetcher).not.toHaveBeenCalled()
  expect((await app.request('/health', undefined, env)).status).toBe(200)
})

test('guest contact returns no tracking ID, content reports require auth, and guest rate guard fails early', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json('received'))
  vi.stubGlobal('fetch', fetcher)
  const received = await post('community/feedback', { kind: 'contact', message: 'Synthetic feedback' }, false)
  expect(received.status).toBe(201)
  expect(await received.json()).toEqual({ received: true })
  expect((await post('community/feedback', { kind: 'content', item: 'test', version: 2, message: 'Synthetic' }, false)).status).toBe(401)
  expect((await post('community/feedback', { kind: 'feedback', message: 'Synthetic' }, false, {
    ...env, COMMUNITY_RATE_LIMIT: { limit: async () => ({ success: false }) },
  })).status).toBe(429)
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('deletion requires confirmation and passes only freshly authenticated session proof to the database', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ eligible: true, requested: false }))
    .mockResolvedValueOnce(Response.json({ eligible: true, requested: false }))
    .mockResolvedValueOnce(Response.json({ id: owner, email: form.email }))
    .mockResolvedValueOnce(Response.json({
      user: { id: owner }, access_token: 'fixture.' + btoa(JSON.stringify({ session_id: reauth })) + '.fixture',
    }))
    .mockResolvedValueOnce(Response.json('requested'))
    .mockResolvedValueOnce(Response.json({ requested: true }))
  vi.stubGlobal('fetch', fetcher)
  expect((await post('auth/delete', { password: form.password })).status).toBe(400)
  expect(fetcher).toHaveBeenCalledTimes(1)
  const deletion = await post('auth/delete', { confirmed: true, password: form.password })
  expect(deletion.status).toBe(202)
  expect(deletion.headers.get('cache-control')).toBe('no-store')
  expect(await deletion.json()).toEqual({ requested: true })
  expect(fetcher.mock.calls[4]).toEqual([
    rpc + 'htn_delete_account',
    expect.objectContaining({ body: JSON.stringify({ p_password_session: reauth }),
      headers: expect.objectContaining({ Authorization: 'Bearer existing-fixture' }) }),
  ])
  expect((await post('auth/delete', {})).status).toBe(202)
  expect(fetcher).toHaveBeenCalledTimes(6)
})

test('admin denial is propagated and export is owner-bound and uncached', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ account: { id: owner }, notebook: [] }))
  vi.stubGlobal('fetch', fetcher)
  expect((await post('admin/ops/lock', { userId: owner, locked: true })).status).toBe(403)
  const exported = await app.request('/api/v1/auth/export', { headers }, env)
  expect(exported.headers.get('cache-control')).toBe('no-store')
  expect(await exported.json()).toEqual({ account: { id: owner }, notebook: [] })
  expect(fetcher.mock.calls[1]).toEqual([rpc + 'htn_data_export',
    expect.objectContaining({ body: '{}', headers: expect.objectContaining({ Authorization: 'Bearer existing-fixture' }) })])
})
