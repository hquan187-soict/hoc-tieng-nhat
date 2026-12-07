import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isObject, isUuid } from '@htn/contracts'

export type LoginRateLimiter = { limit(options: { key: string }): Promise<{ success: boolean }> }
type Env = { Bindings: {
  APP_ENV: 'local' | 'staging'
  LOGIN_RATE_LIMIT?: LoginRateLimiter
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
} }
type AuthContext = Context<Env>
type UpstreamContext = { env: Pick<Env['Bindings'], 'SUPABASE_URL' | 'SUPABASE_PUBLISHABLE_KEY'> }

const auth = new Hono<Env>()
const admin = new Hono<Env>()
const accessLevels = ['owner', 'needs_mfa', 'admin']

async function upstream(c: UpstreamContext, path: string, body?: object, bearer?: string) {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_PUBLISHABLE_KEY) {
    return { status: 503, data: null }
  }
  try {
    const response = await fetch(c.env.SUPABASE_URL + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        apikey: c.env.SUPABASE_PUBLISHABLE_KEY,
        ...(bearer ? { Authorization: bearer } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8_000),
    })
    const data: unknown = response.ok && response.status !== 204 ? await response.json() : null
    return { status: response.status, data }
  } catch {
    return { status: 503, data: null }
  }
}

function failure(c: AuthContext, status: number) {
  if (status === 429) return c.json({ code: 'TRY_LATER' }, 429)
  if (status === 403) return c.json({ code: 'FORBIDDEN' }, 403)
  if (status === 400 || status === 401 || status === 422) return c.json({ code: 'AUTH_FAILED' }, 401)
  return c.json({ code: 'AUTH_UNAVAILABLE' }, 503)
}

function loginRateKey(c: AuthContext) {
  if (c.env.APP_ENV === 'local') return 'local'
  const request = c.req.raw
  if (c.env.APP_ENV !== 'staging' || !('cf' in request) || !request.cf || request.headers.has('CF-Worker')) return
  const ip = request.headers.get('CF-Connecting-IP')
  if (!ip) return
  try {
    if (/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(ip)) {
      const normalized = new URL('http://' + ip).hostname
      if (normalized === ip) return normalized
    }
    if (ip.includes(':') && /^[0-9a-f:.]+$/i.test(ip)) {
      return new URL('http://[' + ip + ']').hostname
    }
  } catch {
    return
  }
}

function bearerOf(c: Context) {
  const bearer = c.req.header('Authorization')
  return bearer && /^Bearer [^\s]+$/i.test(bearer) ? bearer : undefined
}

async function access(c: AuthContext, bearer: string) {
  return upstream(c, '/rest/v1/rpc/htn_account_access', {}, bearer)
}

async function session(c: AuthContext, result: Awaited<ReturnType<typeof upstream>>) {
  if (result.status !== 200) return failure(c, result.status)
  const { data } = result
  if (!isObject(data) || typeof data.access_token !== 'string' ||
      !isObject(data.user) || !isUuid(data.user.id)) return failure(c, 503)
  const permission = await access(c, 'Bearer ' + data.access_token)
  if (permission.status !== 200) return failure(c, permission.status)
  if (typeof permission.data !== 'string' || !accessLevels.includes(permission.data)) {
    return c.json({ code: 'FORBIDDEN' }, 403)
  }
  return c.json({ ownerId: data.user.id, accessToken: data.access_token, access: permission.data })
}

auth.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  await next()
})
auth.use('/login', async (c, next) => {
  if (c.req.method !== 'POST') return next()
  // Read ingress metadata before body-limit middleware can reconstruct the Request.
  const key = loginRateKey(c)
  if (!key || !c.env.LOGIN_RATE_LIMIT) return failure(c, 503)
  try {
    const { success } = await c.env.LOGIN_RATE_LIMIT.limit({ key })
    if (!success) return failure(c, 429)
  } catch {
    return failure(c, 503)
  }
  await next()
})
auth.use('*', bodyLimit({ maxSize: 4096, onError: (c) => c.json({ code: 'INVALID_REQUEST' }, 413) }))

auth.post('/login', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || typeof body.email !== 'string' || typeof body.password !== 'string' ||
      body.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(body.email) ||
      !body.password.length || body.password.length > 1024) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return session(c, await upstream(c, '/auth/v1/token?grant_type=password', {
    email: body.email.trim(), password: body.password,
  }))
})

auth.post('/logout', async (c) => {
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const result = await upstream(c, '/auth/v1/logout?scope=local', {}, bearer)
  return result.status === 204 || result.status === 200 ? c.body(null, 204) : failure(c, result.status)
})

async function withMfa(c: AuthContext, action: (bearer: string) => Promise<Response>) {
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const permission = await access(c, bearer)
  if (permission.status !== 200) return failure(c, permission.status)
  if (permission.data !== 'needs_mfa' && permission.data !== 'admin') return failure(c, 403)
  return action(bearer)
}

async function factors(c: AuthContext, bearer: string) {
  const result = await upstream(c, '/auth/v1/user', undefined, bearer)
  if (result.status !== 200) return { status: result.status, ids: [] }
  const values = isObject(result.data) && Array.isArray(result.data.factors) ? result.data.factors : []
  const ids: string[] = []
  for (const factor of values) {
    if (isObject(factor) && factor.factor_type === 'totp' && factor.status === 'verified' && isUuid(factor.id)) {
      ids.push(factor.id)
    }
  }
  return { status: 200, ids }
}

auth.get('/mfa', (c) => withMfa(c, async (bearer) => {
  const result = await factors(c, bearer)
  return result.status === 200 ? c.json({ factorIds: result.ids }) : failure(c, result.status)
}))

auth.post('/mfa/enroll', (c) => withMfa(c, async (bearer) => {
  const existing = await factors(c, bearer)
  if (existing.status !== 200) return failure(c, existing.status)
  if (existing.ids.length) return c.json({ code: 'USE_EXISTING_FACTOR' }, 409)
  const result = await upstream(c, '/auth/v1/factors', { factor_type: 'totp', issuer: 'Học Tiếng Nhật' }, bearer)
  if (result.status !== 200 && result.status !== 201) return failure(c, result.status)
  if (!isObject(result.data) || !isUuid(result.data.id) || !isObject(result.data.totp) ||
      typeof result.data.totp.secret !== 'string') return failure(c, 503)
  return c.json({ factorId: result.data.id, setupCode: result.data.totp.secret })
}))

auth.post('/mfa/verify', (c) => withMfa(c, async (bearer) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || !isUuid(body.factorId) || typeof body.code !== 'string' ||
      !/^\d{6}$/.test(body.code)) return c.json({ code: 'INVALID_REQUEST' }, 400)
  const path = '/auth/v1/factors/' + body.factorId
  const challenge = await upstream(c, path + '/challenge', {}, bearer)
  if (challenge.status !== 200) return failure(c, challenge.status)
  if (!isObject(challenge.data) || !isUuid(challenge.data.id)) return failure(c, 503)
  return session(c, await upstream(c, path + '/verify', { challenge_id: challenge.data.id, code: body.code }, bearer))
}))

admin.get('/', async (c) => {
  c.header('Cache-Control', 'no-store')
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const result = await upstream(c, '/rest/v1/rpc/htn_admin_check', {}, bearer)
  if (result.status !== 200) return failure(c, result.status)
  return result.data === true ? c.json({ status: 'ok' }) : failure(c, 403)
})

export { auth, admin, upstream, bearerOf }
