import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isObject, isPushEnvelope, isUuid, PUSH_BYTES } from '@htn/contracts'

type Env = {
  Bindings: {
    SUPABASE_URL: string
    SUPABASE_PUBLISHABLE_KEY: string
  }
}

const sync = new Hono<Env>()

sync.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  if (!/^Bearer [^\s]+$/i.test(c.req.header('Authorization') ?? '')) {
    return c.json({ code: 'AUTH_REQUIRED' }, 401)
  }
  await next()
})

async function rpc(c: Context<Env>, name: 'htn_sync_push' | 'htn_sync_read', args: object) {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_PUBLISHABLE_KEY) {
    return c.json({ code: 'SYNC_UNAVAILABLE' }, 503)
  }
  try {
    const response = await fetch(`${c.env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: c.req.header('Authorization')!,
        apikey: c.env.SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8_000),
    })
    if (response.status === 401) return c.json({ code: 'AUTH_REQUIRED' }, 401)
    if (response.status === 403) return c.json({ code: 'FORBIDDEN' }, 403)
    if (response.status === 400) return c.json({ code: 'INVALID_REQUEST' }, 400)
    if (response.status === 429) {
      const retryAfter = response.headers.get('Retry-After')
      if (retryAfter) c.header('Retry-After', retryAfter)
      return c.json({ code: 'QUOTA' }, 429)
    }
    if (!response.ok) return c.json({ code: 'SYNC_UNAVAILABLE' }, 503)
    const result: unknown = await response.json()
    if (!isObject(result)) return c.json({ code: 'SYNC_UNAVAILABLE' }, 503)
    if (result.code === 'INVALID_CURSOR') return c.json({ code: 'INVALID_CURSOR' }, 400)
    if (result.code === 'CURSOR_EXPIRED') return c.json({ code: 'CURSOR_EXPIRED' }, 410)
    if (result.code === 'SNAPSHOT_UNAVAILABLE') return c.json({ code: 'SNAPSHOT_UNAVAILABLE' }, 503)
    return c.json(result)
  } catch {
    return c.json({ code: 'SYNC_UNAVAILABLE' }, 503)
  }
}

sync.post('/push', bodyLimit({
  maxSize: PUSH_BYTES,
  onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413),
}), async (c) => {
  const body = await c.req.json().catch(() => null)
  if (!isPushEnvelope(body)) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return rpc(c, 'htn_sync_push', {
    p_device_id: body.deviceId,
    p_batch_id: body.batchId,
    p_events: body.events,
  })
})

sync.get('/pull', async (c) => {
  const cursor = c.req.query('cursor')
  if (cursor !== undefined && !isUuid(cursor)) return c.json({ code: 'INVALID_CURSOR' }, 400)
  return rpc(c, 'htn_sync_read', { p_cursor: cursor ?? null, p_snapshot: false })
})

sync.get('/snapshot', (c) => rpc(c, 'htn_sync_read', { p_cursor: null, p_snapshot: true }))

export default sync
