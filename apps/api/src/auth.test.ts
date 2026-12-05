import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const env = {
  APP_ENV: 'local' as const,
  PILOT_DAU_LIMIT: 15,
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'fixture-gateway-binding',
}
const owner = '31000000-0000-4000-8000-000000000001'
const factor = '31000000-0000-4000-8000-000000000002'
const challenge = '31000000-0000-4000-8000-000000000003'
const headers = { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' }
const auth = '/api/v1/auth'
const upstream = { access_token: 'fixture-session', refresh_token: 'fixture-unused', user: { id: owner } }
const post = (path: string, body: object) => app.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, env)

afterEach(() => vi.unstubAllGlobals())

test('signs in only an allowlisted account and strips unneeded session data', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(upstream))
    .mockResolvedValueOnce(Response.json(null))
    .mockResolvedValueOnce(Response.json(upstream))
    .mockResolvedValueOnce(Response.json('owner'))
  vi.stubGlobal('fetch', fetcher)
  const form = { email: 'owner@example.invalid', password: 'fixture-value' }
  expect((await post(auth + '/login', form)).status).toBe(403)
  const signedIn = await post(auth + '/login', form)
  expect(signedIn.headers.get('Cache-Control')).toBe('no-store')
  expect(await signedIn.json()).toEqual({ ownerId: owner, accessToken: 'fixture-session', access: 'owner' })
  expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer fixture-session' })
  expect((await post(auth + '/signup', form)).status).toBe(404)
})

test('logout delegates to Supabase for exactly the current session', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  expect((await post(auth + '/logout', {})).status).toBe(204)
  expect(fetcher.mock.calls[0]?.[0]).toBe(env.SUPABASE_URL + '/auth/v1/logout?scope=local')
})

test('admin route trusts the database AAL and membership check', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(false))
    .mockResolvedValueOnce(Response.json(true))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request('/api/v1/admin', undefined, env)).status).toBe(401)
  expect((await app.request('/api/v1/admin', { headers }, env)).status).toBe(403)
  expect((await app.request('/api/v1/admin', { headers }, env)).status).toBe(200)
})

test('requests a fresh TOTP challenge and takes elevated access from the verified session', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json('needs_mfa'))
    .mockResolvedValueOnce(Response.json({ id: challenge }))
    .mockResolvedValueOnce(Response.json(upstream))
    .mockResolvedValueOnce(Response.json('admin'))
  vi.stubGlobal('fetch', fetcher)
  const verified = await post(auth + '/mfa/verify', { factorId: factor, code: '123456' })
  expect(verified.status).toBe(200)
  expect(await verified.json()).toMatchObject({ access: 'admin' })
  expect(fetcher.mock.calls[1]?.[0]).toBe(env.SUPABASE_URL + '/auth/v1/factors/' + factor + '/challenge')
  expect(JSON.parse(String(fetcher.mock.calls[2]?.[1]?.body))).toEqual({ challenge_id: challenge, code: '123456' })
})
