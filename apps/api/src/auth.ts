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

function loginRateKey(c: Context<Env>) {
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
auth.use('*', async (c, next) => {
  if (c.req.method !== 'POST' || !/\/(login|register|delete)\/?$/.test(c.req.path)) return next()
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

function credentials(body: unknown) {
  if (!isObject(body) || typeof body.email !== 'string' || typeof body.password !== 'string' ||
      body.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(body.email) ||
      !body.password.length || body.password.length > 1024) return
  return { email: body.email.trim(), password: body.password }
}

const passwordGrant = '/auth/v1/token?grant_type=password'
auth.post('/login', async (c) => {
  const input = credentials(await c.req.json().catch(() => null))
  if (!input) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return session(c, await upstream(c, passwordGrant, input))
})

auth.post('/register', async (c) => {
  if (c.env.APP_ENV !== 'local') return c.json({ code: 'REGISTRATION_CLOSED' }, 403)
  const input = credentials(await c.req.json().catch(() => null))
  if (!input) return c.json({ code: 'INVALID_REQUEST' }, 400)
  const gate = await upstream(c, '/rest/v1/rpc/htn_public_status', {})
  if (!isObject(gate.data) || gate.status !== 200) return failure(c, 503)
  if (gate.data.registration !== 'open') return c.json({ code: 'REGISTRATION_CLOSED' }, 403)
  const result = await upstream(c, passwordGrant, input)
  if (result.status !== 200) return failure(c, result.status)
  if (!isObject(result.data) || typeof result.data.access_token !== 'string') return failure(c, 503)
  const bearer = 'Bearer ' + result.data.access_token
  const claim = await upstream(c, '/rest/v1/rpc/htn_registration_claim', {}, bearer)
  if (claim.status === 200 && claim.data === 'active') return session(c, result)
  await upstream(c, '/auth/v1/logout?scope=local', {}, bearer)
  return claim.status === 200 ? c.json({ code: 'REGISTRATION_CLOSED' }, 403) : failure(c, claim.status)
})

auth.get('/export', async (c) => {
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const result = await upstream(c, '/rest/v1/rpc/htn_data_export', {}, bearer)
  if (result.status !== 200) return failure(c, result.status)
  return isObject(result.data) ? c.json(result.data) : failure(c, 503)
})

auth.get('/delete', async (c) => {
  if (c.env.APP_ENV !== 'local') return c.json({ eligible: false, requested: false })
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const result = await upstream(c, '/rest/v1/rpc/htn_deletion_status', {}, bearer)
  if (result.status !== 200) return failure(c, result.status)
  return isObject(result.data) ? c.json(result.data) : failure(c, 503)
})

auth.post('/delete', async (c) => {
  if (c.env.APP_ENV !== 'local') return failure(c, 403)
  const bearer = bearerOf(c)
  if (!bearer) return failure(c, 401)
  const state = await upstream(c, '/rest/v1/rpc/htn_deletion_status', {}, bearer)
  if (state.status !== 200) return failure(c, state.status)
  if (!isObject(state.data)) return failure(c, 503)
  if (state.data.requested === true) return c.json({ requested: true }, 202)
  if (state.data.eligible !== true) return failure(c, 403)
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || body.confirmed !== true || typeof body.password !== 'string' ||
      !body.password.length || body.password.length > 1024) return c.json({ code: 'INVALID_REQUEST' }, 400)
  const current = await upstream(c, '/auth/v1/user', undefined, bearer)
  if (current.status !== 200) return failure(c, current.status)
  if (!isObject(current.data) || typeof current.data.email !== 'string' || !isUuid(current.data.id)) return failure(c, 503)
  const proof = await upstream(c, passwordGrant, { email: current.data.email, password: body.password })
  if (proof.status !== 200) return failure(c, proof.status)
  if (!isObject(proof.data) || !isObject(proof.data.user) || proof.data.user.id !== current.data.id ||
      typeof proof.data.access_token !== 'string') return failure(c, 503)
  const passwordSession = tokenSessionId(proof.data.access_token)
  const result = passwordSession
    ? await upstream(c, '/rest/v1/rpc/htn_delete_account', { p_password_session: passwordSession }, bearer)
    : { status: 503, data: null }
  if (result.status === 200 && result.data === 'requested') return c.json({ requested: true }, 202)
  await upstream(c, '/auth/v1/logout?scope=local', {}, 'Bearer ' + proof.data.access_token)
  return failure(c, result.data === 'reauth_required' ? 401 : result.status === 200 ? 503 : result.status)
})

function tokenSessionId(token: string): string | undefined {
  try {
    // GoTrue supplied this token. The database verifies the session owner and password proof.
    const payload: unknown = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    if (isObject(payload) && isUuid(payload.session_id)) return payload.session_id
  } catch { return }
}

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

export { auth, admin, upstream, bearerOf, loginRateKey }
export type { Env }
