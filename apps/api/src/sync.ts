import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isFSRSWeights, isObject, isPushEnvelope, isQuestionRevision, isRetention, isUuid, PUSH_BYTES, readSnapshot } from '@htn/contracts'
import { replayMemory } from '@htn/fsrs'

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

type SyncRPC = 'htn_course_exchange' | 'htn_notebook_exchange' | 'htn_sync_push' | 'htn_sync_read' | 'htn_memory_configure' | 'htn_memory_undo' | 'htn_memory_invalidate_question'

async function rpc(c: Context<Env>, name: SyncRPC, args: object, project = false) {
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
    if (result.code === 'INVALID_CONFIG' || result.code === 'INVALID_QUESTION_REVISION') return c.json(result, 400)
    if (['NOT_LATEST_REVIEW', 'CONFIG_CONFLICT', 'CONFIRMATION_REQUIRED', 'STALE_OPTIMIZER_PREVIEW', 'INSUFFICIENT_HISTORY']
      .includes(String(result.code))) return c.json(result, 409)
    if (project) {
      const snapshot = readSnapshot(result)
      return c.json({ cursor: snapshot.cursor, ...await replayMemory(snapshot.changes) })
    }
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
  const retained = c.req.query('retained')
  if (cursor !== undefined && !isUuid(cursor)) return c.json({ code: 'INVALID_CURSOR' }, 400)
  if (retained !== undefined && retained !== 'true') return c.json({ code: 'INVALID_REQUEST' }, 400)
  return rpc(c, 'htn_sync_read', { p_cursor: cursor ?? null, p_snapshot: false,
    ...(retained && { p_retained: true }) })
})

sync.get('/snapshot', (c) => rpc(c, 'htn_sync_read', { p_cursor: null, p_snapshot: true }))
sync.get('/memory', (c) => rpc(c, 'htn_sync_read', { p_cursor: null, p_snapshot: true }, true))

sync.use('/memory/*', bodyLimit({ maxSize: 2048, onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413) }))

sync.post('/memory/config', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || !isUuid(body.configId) || !isRetention(body.retention)) {
    return c.json({ code: 'INVALID_CONFIG' }, 400)
  }
  if (body.weights === undefined) {
    return rpc(c, 'htn_memory_configure', { p_id: body.configId, p_retention: body.retention })
  }
  if (!isFSRSWeights(body.weights) || !isUuid(body.baseCursor) || body.confirmed !== true) {
    return c.json({ code: 'INVALID_CONFIG' }, 400)
  }
  return rpc(c, 'htn_memory_configure', {
    p_id: body.configId, p_retention: body.retention, p_weights: body.weights,
    p_base_cursor: body.baseCursor, p_confirmed: true,
  })
})

sync.post('/memory/undo', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || !isUuid(body.eventId)) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return rpc(c, 'htn_memory_undo', { p_event_id: body.eventId })
})

sync.post('/memory/invalidate-question', async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || !isQuestionRevision(body.revisionId)) return c.json({ code: 'INVALID_QUESTION_REVISION' }, 400)
  return rpc(c, 'htn_memory_invalidate_question', { p_revision: body.revisionId })
})

sync.post('/notebook', bodyLimit({ maxSize: 524_288,
  onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413),
}), async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || Object.keys(body).some((key) => key !== 'cursor' && key !== 'operations') || typeof body.cursor !== 'number' || !Number.isSafeInteger(body.cursor) || body.cursor < 0
    || !Array.isArray(body.operations) || body.operations.length > 20) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return rpc(c, 'htn_notebook_exchange', { p_cursor: body.cursor, p_operations: body.operations })
})

sync.post('/course', bodyLimit({ maxSize: 65_536,
  onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413),
}), async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  if (!isObject(body) || Object.keys(body).some((key) => key !== 'cursor' && key !== 'changes') || typeof body.cursor !== 'number' || !Number.isSafeInteger(body.cursor) || body.cursor < 0
    || !Array.isArray(body.changes) || body.changes.length > 200) return c.json({ code: 'INVALID_REQUEST' }, 400)
  return rpc(c, 'htn_course_exchange', { p_cursor: body.cursor, p_changes: body.changes })
})

export default sync
