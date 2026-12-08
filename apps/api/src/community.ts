import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isObject, isUuid } from '@htn/contracts'
import { bearerOf, loginRateKey, upstream } from './auth'
import type { Env, LoginRateLimiter } from './auth'

type CommunityEnv = { Bindings: Env['Bindings'] & { COMMUNITY_RATE_LIMIT?: LoginRateLimiter } }
const community = new Hono<CommunityEnv>()
const ops = new Hono<Env>()

function reply(c: Context, result: Awaited<ReturnType<typeof upstream>>) {
  if (result.status === 200) return c.json(result.data)
  if (result.status === 401 || result.status === 403) return c.json({ code: 'FORBIDDEN' }, result.status)
  if (result.status === 400) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return c.json({ code: 'UNAVAILABLE' }, 503)
}

community.get('/status', async (c) => {
  c.header('Cache-Control', 'no-store')
  return reply(c, await upstream(c, '/rest/v1/rpc/htn_public_status', {}))
})

community.use('/feedback', async (c, next) => {
  if (c.req.method !== 'POST') return next()
  const key = loginRateKey(c)
  if (!key || !c.env.COMMUNITY_RATE_LIMIT) return c.json({ code: 'UNAVAILABLE' }, 503)
  try {
    if (!(await c.env.COMMUNITY_RATE_LIMIT.limit({ key })).success) return c.json({ code: 'TRY_LATER' }, 429)
  } catch { return c.json({ code: 'UNAVAILABLE' }, 503) }
  await next()
})
community.post('/feedback', bodyLimit({ maxSize: 8192, onError: (c) => c.json({ code: 'INVALID_REQUEST' }, 413) }), async (c) => {
  const bearer = bearerOf(c)
  if (!bearer && c.req.header('Authorization')) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || (body.kind !== 'contact' && body.kind !== 'feedback' && body.kind !== 'content') ||
      typeof body.message !== 'string' || !body.message.trim() || body.message.length > 1000 ||
      (body.email !== undefined && (typeof body.email !== 'string' || body.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))) return c.json({ code: 'INVALID_REQUEST' }, 400)
  if (body.kind === 'content') {
    if (!bearer) return c.json({ code: 'AUTH_REQUIRED' }, 401)
    if (typeof body.item !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(body.item) ||
        typeof body.version !== 'number' || !Number.isInteger(body.version) ||
        body.version < 1 || body.version > 2147483647 || body.email !== undefined) return c.json({ code: 'INVALID_REQUEST' }, 400)
  }
  const result = await upstream(c, '/rest/v1/rpc/htn_community_submit', {
    p_kind: body.kind, p_message: body.message.trim(), p_email: body.email ?? null,
    p_item: body.kind === 'content' ? body.item : null, p_version: body.kind === 'content' ? body.version : null,
  }, bearer)
  if (result.status !== 200) return reply(c, result)
  if (result.data === 'limited') return c.json({ code: 'TRY_LATER' }, 429)
  return result.data === 'received' ? c.json({ received: true }, 201) : c.json({ code: 'UNAVAILABLE' }, 503)
})

ops.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  if (!bearerOf(c)) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  await next()
})
ops.use('*', bodyLimit({ maxSize: 4096, onError: (c) => c.json({ code: 'INVALID_REQUEST' }, 413) }))
ops.get('/', async (c) => {
  const query = c.req.query('q') ?? ''
  if (query.length > 254) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return reply(c, await upstream(c, '/rest/v1/rpc/htn_ops_overview', { p_query: query }, bearerOf(c)))
})
ops.post('/lock', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || !isUuid(body.userId) || typeof body.locked !== 'boolean') return c.json({ code: 'INVALID_REQUEST' }, 400)
  const result = await upstream(c, '/rest/v1/rpc/htn_ops_lock', { p_user: body.userId, p_locked: body.locked }, bearerOf(c))
  if (result.status === 200 && result.data === false) return c.json({ code: 'NOT_FOUND' }, 404)
  return reply(c, result)
})
ops.post('/settings', async (c) => {
  if (c.env.APP_ENV !== 'local') return c.json({ code: 'FORBIDDEN' }, 403)
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || typeof body.enabled !== 'boolean' || typeof body.cap !== 'number' ||
      !Number.isInteger(body.cap) || body.cap < 1 || body.cap > 100 ||
      (body.service !== 'operational' && body.service !== 'maintenance' && body.service !== 'disrupted')) {
    return c.json({ code: 'INVALID_REQUEST' }, 400)
  }
  const result = await upstream(c, '/rest/v1/rpc/htn_ops_settings',
    { p_enabled: body.enabled, p_cap: body.cap, p_service: body.service }, bearerOf(c))
  if (result.status === 200 && result.data === false) return c.json({ code: 'FORBIDDEN' }, 403)
  return reply(c, result)
})
export { community, ops }
