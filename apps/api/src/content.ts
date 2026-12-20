import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isObject } from '@htn/contracts'
import { PACK_BYTES, verifyPack } from '@htn/content'
import { bearerOf, upstream } from './auth'
import { audioBytes, offlineAudio } from './offline-audio'

type Env = { Bindings: { APP_ENV: 'local' | 'staging'; API_ORIGIN?: string; SUPABASE_URL: string; SUPABASE_PUBLISHABLE_KEY: string } }
const content = new Hono<Env>()
const contentActions = new Set(['inspect', 'preview', 'import', 'approve', 'publish', 'rollback'])

function contentResponse(c: Context<Env>, result: Awaited<ReturnType<typeof upstream>>, manifest = false) {
  if (result.status === 401) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  if (result.status === 403) return c.json({ code: 'FORBIDDEN' }, 403)
  if (result.status === 429) return c.json({ code: 'TRY_LATER' }, 429)
  if (result.status !== 200) return c.json({ code: 'CONTENT_UNAVAILABLE' }, 503)
  if (isObject(result.data) && typeof result.data.code === 'string') {
    if (result.data.code === 'INVALID_ENTRIES' || result.data.code === 'INVALID_ACTION' ||
        manifest && (result.data.code.startsWith('INVALID_') || result.data.code === 'BLOB_MISMATCH')) return c.json(result.data, 400)
    return c.json(result.data, 409)
  }
  return c.json(result.data)
}

content.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  await next()
})

const requireOwner: MiddlewareHandler<Env> = async (c, next) => {
  const bearer = bearerOf(c)
  if (!bearer) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  const permission = await upstream(c, '/rest/v1/rpc/htn_content_owner', {}, bearer)
  if (permission.status !== 200) return contentResponse(c, permission)
  if (permission.data !== true) {
    return c.json({ code: 'FORBIDDEN' }, 403)
  }
  await next()
}

content.get('/content/audio', requireOwner, (c) => c.json(offlineAudio))
content.get('/content/audio/:id', requireOwner, (c) => {
  const body = audioBytes(c.req.param('id'))
  return body ? c.body(body, 200, { 'Content-Type': 'audio/wav', 'Content-Length': String(body.length) })
    : c.json({ code: 'NOT_FOUND' }, 404)
})
content.get('/content', requireOwner, async (c) => contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_pack', {}, bearerOf(c))))
content.get('/content/:version', requireOwner, async (c) => {
  const version = c.req.param('version')
  if (!/^[1-9][0-9]{0,9}$/.test(version) || Number(version) > 2_147_483_647) return c.json({ code: 'INVALID_VERSION' }, 400)
  return contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_pack', { p_version: Number(version) }, bearerOf(c)))
})

content.post('/admin/content', bodyLimit({
  maxSize: PACK_BYTES,
  onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413),
}), async (c) => {
  const bearer = bearerOf(c)
  if (!bearer) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  const data: unknown = await c.req.json().catch(() => null)
  if (!isObject(data) || typeof data.action !== 'string' || !contentActions.has(data.action)) {
    return c.json({ code: 'INVALID_ACTION' }, 400)
  }
  return contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_admin', { p_request: data }, bearer))
})

const manifestActions = new Set([...contentActions, 'stage-pack', 'stage-audio', 'correct'])

function manifestEnabled(c: Context<Env>) {
  const url = new URL(c.req.url)
  if (c.env.APP_ENV === 'staging') return url.protocol === 'https:' && url.origin === c.env.API_ORIGIN
  const host = url.hostname
  return c.env.APP_ENV === 'local' && (host === '127.0.0.1' || host === 'localhost')
}

content.post('/admin/content-v2', bodyLimit({
  maxSize: 2 * PACK_BYTES + 2048,
  onError: (c) => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413),
}), async (c) => {
  if (!manifestEnabled(c)) return c.json({ code: 'NOT_FOUND' }, 404)
  const bearer = bearerOf(c)
  if (!bearer) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  const data: unknown = await c.req.json().catch(() => null)
  if (!isObject(data) || typeof data.action !== 'string' || !manifestActions.has(data.action)) {
    return c.json({ code: 'INVALID_ACTION' }, 400)
  }
  if (c.env.APP_ENV === 'staging' && ['preview', 'import'].includes(data.action) &&
      (!isObject(data.manifest) || data.manifest.fixture !== false)) return c.json({ code: 'INVALID_MANIFEST' }, 400)
  if (data.action === 'stage-pack') {
    if (typeof data.body !== 'string') return c.json({ code: 'INVALID_BLOB' }, 400)
    try {
      const payload: unknown = JSON.parse(data.body)
      if (!isObject(payload)) return c.json({ code: 'INVALID_BLOB' }, 400)
      await verifyPack({ schemaVersion: 1, generation: 1, version: payload.version, payload: data.body,
        bytes: new TextEncoder().encode(data.body).byteLength, sha256: data.sha256 })
    } catch { return c.json({ code: 'INVALID_ENTRIES' }, 400) }
  }
  return contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_v2_admin', { p_request: data }, bearer), true)
})

async function readManifest(c: Context<Env>) {
  if (!manifestEnabled(c)) return c.json({ code: 'NOT_FOUND' }, 404)
  const { version, kind, id } = c.req.param()
  if (version && !/^[1-9][0-9]{0,8}$/.test(version)) return c.json({ code: 'INVALID_VERSION' }, 400)
  if (kind && (kind !== 'pack' && kind !== 'audio' || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id))) return c.json({ code: 'NOT_FOUND' }, 404)
  const result = await upstream(c, '/rest/v1/rpc/htn_content_v2_read', { p_version: version ? Number(version) : null,
    p_kind: kind ?? null, p_id: id ?? null }, bearerOf(c))
  if (result.status === 200 && result.data === null) return c.json({ code: 'NOT_FOUND' }, 404)
  if (kind === 'audio' && result.status === 200 && isObject(result.data) && typeof result.data.body === 'string') {
    const audio = atob(result.data.body)
    return c.body(Uint8Array.from(audio, (ch) => ch.charCodeAt(0)), 200,
      { 'Content-Type': audio.slice(4, 8) === 'ftyp' ? 'audio/mp4' : 'audio/wav' })
  }
  return contentResponse(c, result)
}

content.get('/content-v2', requireOwner, readManifest)
content.get('/content-v2/:version', requireOwner, readManifest)
content.get('/content-v2/:version/:kind/:id', requireOwner, readManifest)

export default content
