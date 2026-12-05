import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isObject } from '@htn/contracts'
import { PACK_BYTES } from '@htn/content'
import { bearerOf, upstream } from './auth'
import { audioBytes, offlineAudio } from './offline-audio'

type Env = { Bindings: { SUPABASE_URL: string; SUPABASE_PUBLISHABLE_KEY: string } }
const content = new Hono<Env>()
const contentActions = new Set(['inspect', 'preview', 'import', 'approve', 'publish', 'rollback'])

function contentResponse(c: Context<Env>, result: Awaited<ReturnType<typeof upstream>>) {
  if (result.status === 401) return c.json({ code: 'AUTH_REQUIRED' }, 401)
  if (result.status === 403) return c.json({ code: 'FORBIDDEN' }, 403)
  if (result.status === 429) return c.json({ code: 'TRY_LATER' }, 429)
  if (result.status !== 200) return c.json({ code: 'CONTENT_UNAVAILABLE' }, 503)
  if (isObject(result.data) && typeof result.data.code === 'string') {
    if (result.data.code === 'INVALID_ENTRIES' || result.data.code === 'INVALID_ACTION') return c.json(result.data, 400)
    return c.json(result.data, 409)
  }
  return c.json(result.data)
}

content.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  await next()
})

content.get('/content/audio', (c) => c.json(offlineAudio))
content.get('/content/audio/:id', (c) => {
  const body = audioBytes(c.req.param('id'))
  return body ? c.body(body, 200, { 'Content-Type': 'audio/wav', 'Content-Length': String(body.length) })
    : c.json({ code: 'NOT_FOUND' }, 404)
})
content.get('/content', async (c) => contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_pack', {})))
content.get('/content/:version', async (c) => {
  const version = c.req.param('version')
  if (!/^[1-9][0-9]{0,9}$/.test(version) || Number(version) > 2_147_483_647) return c.json({ code: 'INVALID_VERSION' }, 400)
  return contentResponse(c, await upstream(c, '/rest/v1/rpc/htn_content_pack', { p_version: Number(version) }))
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

export default content
