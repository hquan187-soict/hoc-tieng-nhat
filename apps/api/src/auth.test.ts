import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const env = {
  APP_ENV: 'local' as const,
  PILOT_DAU_LIMIT: 15,
  LOGIN_RATE_LIMIT: { limit: async () => ({ success: true }) },
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'fixture-gateway-binding',
}
const owner = '31000000-0000-4000-8000-000000000001'
const factor = '31000000-0000-4000-8000-000000000002'
const challenge = '31000000-0000-4000-8000-000000000003'
const headers = { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' }
const auth = '/api/v1/auth'
const form = { email: 'owner@example.invalid', password: 'fixture-value' }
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
  expect((await post(auth + '/login', form)).status).toBe(403)
  const signedIn = await post(auth + '/login', form)
  expect(signedIn.headers.get('Cache-Control')).toBe('no-store')
  expect(await signedIn.json()).toEqual({ ownerId: owner, accessToken: 'fixture-session', access: 'owner', refreshToken: upstream.refresh_token })
  expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer fixture-session' })
  expect((await post(auth + '/signup', form)).status).toBe(404)
})

test('blocks an over-limit login before contacting GoTrue and leaves health available', async () => {
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const limit = vi.fn().mockResolvedValue({ success: false })
  const bindings = { ...env, LOGIN_RATE_LIMIT: { limit } }
  const attempt = await app.request(auth + '/login', { method: 'POST', headers, body: JSON.stringify(form) }, bindings)
  expect(attempt.status).toBe(429)
  expect(attempt.headers.get('Cache-Control')).toBe('no-store')
  expect(await attempt.json()).toEqual({ code: 'TRY_LATER' })
  expect(limit).toHaveBeenCalledExactlyOnceWith({ key: 'local' })
  expect((await app.request(auth + '/refresh', { method: 'POST', headers, body: '{}' }, bindings)).status).toBe(429)
  expect((await app.request('/health', undefined, bindings)).status).toBe(200)
  expect(fetcher).not.toHaveBeenCalled()
})

test('uses the normalized Cloudflare client IP on direct staging ingress', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 400 }))
  vi.stubGlobal('fetch', fetcher)
  const limit = vi.fn().mockResolvedValue({ success: true })
  const bindings = { ...env, APP_ENV: 'staging' as const, LOGIN_RATE_LIMIT: { limit } }
  for (const ip of ['2001:db8:0:0::1', '2001:db8::1', '192.0.2.12']) {
    const request = Object.assign(new Request('https://fixture.example.invalid' + auth + '/login', {
      method: 'POST', headers: { ...headers, 'CF-Connecting-IP': ip }, body: JSON.stringify(form),
    }), { cf: { colo: 'FRA' } })
    expect((await app.request(request, undefined, bindings)).status).toBe(401)
  }
  expect(limit.mock.calls).toEqual([[{ key: '[2001:db8::1]' }], [{ key: '[2001:db8::1]' }], [{ key: '192.0.2.12' }]])
  expect(fetcher).toHaveBeenCalledTimes(3)
})

test('rejects staging requests without direct Cloudflare ingress metadata or a valid address', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const limit = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const bindings = { ...env, APP_ENV: 'staging' as const, LOGIN_RATE_LIMIT: { limit } }
  const cases: { cf?: object; ingress: Record<string, string> }[] = [
    { cf: undefined, ingress: { 'CF-Connecting-IP': '192.0.2.12' } },
    { cf: {}, ingress: {} },
    { cf: {}, ingress: { 'CF-Connecting-IP': 'not-an-address' } },
    { cf: {}, ingress: { 'CF-Connecting-IP': '192.0.2.12', 'CF-Worker': 'fixture.example.invalid' } },
  ]
  for (const { cf, ingress } of cases) {
    const request = Object.assign(new Request('https://fixture.example.invalid' + auth + '/login', {
      method: 'POST', headers: { ...headers, ...ingress }, body: JSON.stringify(form),
    }), { cf })
    expect((await app.request(request, undefined, bindings)).status).toBe(503)
  }
  expect(limit).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})

test('fails closed when the binding is absent or unavailable', async () => {
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const unavailable = { limit: vi.fn().mockRejectedValue(new Error('fixture binding unavailable')) }
  for (const binding of [undefined, unavailable]) {
    const response = await app.request(auth + '/login', { method: 'POST', headers, body: JSON.stringify(form) },
      { ...env, LOGIN_RATE_LIMIT: binding })
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ code: 'AUTH_UNAVAILABLE' })
  }
  expect(fetcher).not.toHaveBeenCalled()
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

test('rotates through GoTrue and rejects reuse and invalid grants uniformly', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(upstream))
    .mockResolvedValueOnce(Response.json('owner'))
    .mockResolvedValueOnce(new Response(null, { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', fetcher)
  const result = await post(auth + '/refresh', { refreshToken: 'old' })
  expect(await result.json()).toMatchObject({ refreshToken: upstream.refresh_token, access: 'owner' })
  expect(fetcher.mock.calls[0][0]).toBe(env.SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token')
  expect(fetcher.mock.calls[0][1]?.body).toBe(JSON.stringify({ refresh_token: 'old' }))
  for (const refreshToken of ['old', 'invalid', '']) {
    const denied = await post(auth + '/refresh', { refreshToken })
    expect(denied.status).toBe(401)
    expect(await denied.json()).toEqual({ code: 'AUTH_FAILED' })
  }
})

test.each(['admin', 'needs_mfa'])('never issues a persistent %s session', async (access) => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.includes('/rpc/') ? access : upstream)))
  expect(await (await post(auth + '/login', form)).json()).not.toHaveProperty('refreshToken')
  expect((await post(auth + '/refresh', { refreshToken: 'old' })).status).toBe(401)
})
