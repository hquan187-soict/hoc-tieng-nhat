import { createHash } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import app from './index'

const env = {
  APP_ENV: 'local' as const,
  PILOT_DAU_LIMIT: 15,
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_PUBLISHABLE_KEY: 'fixture-gateway-binding',
}
afterEach(() => vi.unstubAllGlobals())

const owner = { headers: { Authorization: 'Bearer fixture-owner' } }
const reads = ['content', 'content/1', 'content/audio', 'content/audio/clip', 'content-v2',
  'content-v2/1', 'content-v2/1/pack/sample', 'content-v2/1/audio/clip']

test.each(reads)('%s requires active owner access before any read', async (path) => {
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const url = '/api/v1/' + path
  expect((await app.request(url, {}, env)).status).toBe(401)
  expect((await app.request(url, { method: 'HEAD' }, env)).status).toBe(401)
  expect(fetcher).not.toHaveBeenCalled()
  for (const level of [false, null, 'admin', 'owner']) {
    fetcher.mockResolvedValueOnce(Response.json(level))
    expect((await app.request(url, owner, env)).status).toBe(403)
  }
  expect(fetcher).toHaveBeenCalledTimes(4)
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toBe(env.SUPABASE_URL + '/rest/v1/rpc/htn_content_owner')
    expect(init?.headers).toMatchObject(owner.headers)
  }
})

test.each(reads.filter(path => !path.startsWith('content/audio')))('%s forwards the verified session', async path => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json({}))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request('/api/v1/' + path, owner, env)).status).toBe(200)
  expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject(owner.headers)
})

test('maps the pack RPC for the owner', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json(null))
  vi.stubGlobal('fetch', fetcher)
  const response = await app.request('/api/v1/content', owner, env)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toBeNull()
  expect(fetcher.mock.calls[1]?.[0]).toBe(env.SUPABASE_URL + '/rest/v1/rpc/htn_content_pack')
})

test('fails closed on an upstream redirect without forwarding the server binding', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.redirect('https://other.example.invalid'))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request('/api/v1/content', owner, env)).status).toBe(503)
  expect(fetcher.mock.calls[0]?.[1]?.redirect).toBe('manual')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('forwards an admin action only through the AAL2-enforcing RPC and maps approval conflicts', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ code: 'REVIEW_REQUIRED' }))
  vi.stubGlobal('fetch', fetcher)
  const path = '/api/v1/admin/content'
  const data = { action: 'publish', draftId: '1'.repeat(64) }
  const unauthenticated = await app.request(path, { method: 'POST', body: JSON.stringify(data) }, env)
  expect(unauthenticated.status).toBe(401)
  expect(fetcher).not.toHaveBeenCalled()
  const init = {
    method: 'POST',
    headers: { Authorization: 'Bearer fixture-session', 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }
  expect((await app.request(path, init, env)).status).toBe(403)
  expect((await app.request(path, init, env)).status).toBe(409)
  expect(fetcher.mock.calls[0]?.[0]).toBe(env.SUPABASE_URL + '/rest/v1/rpc/htn_content_admin')
})

test('serves the exact fixture audio bytes identified by the owner manifest', async () => {
  vi.stubGlobal('fetch', async () => Response.json(true))
  const response = await app.request('/api/v1/content/audio', owner, env)
  expect(response.status).toBe(200)
  const manifest = await response.json() as { clips: { id: string; language: string; bytes: number; sha256: string }[] }
  expect(manifest.clips.map((track) => track.language)).toEqual(['ja-JP', 'vi-VN'])
  for (const clip of manifest.clips) {
    const audio = await app.request('/api/v1/content/audio/' + clip.id, owner, env)
    expect(audio.headers.get('Content-Type')).toBe('audio/wav')
    const body = Buffer.from(await audio.arrayBuffer())
    expect(body.length).toBe(clip.bytes)
    expect(createHash('sha256').update(body).digest('hex')).toBe(clip.sha256)
  }
  expect((await app.request('/api/v1/content/audio/missing', owner, env)).status).toBe(404)
})

test('fixed Worker serves v2 through owner and admin RPCs and rejects fixture imports', async () => {
  const bindings = { ...env, APP_ENV: 'staging' as const, API_ORIGIN: 'https://worker.example.invalid' }
  const base = bindings.API_ORIGIN + '/api/v1/'
  expect((await app.request(base + 'admin/content-v2', { method: 'POST' }, { ...bindings, API_ORIGIN: undefined })).status).toBe(404)
  expect((await app.request('https://other.example.invalid/api/v1/admin/content-v2', { method: 'POST' }, bindings)).status).toBe(404)
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(true))
    .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({}, { status: 403 }))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request(base + 'content-v2', {}, bindings)).status).toBe(401)
  expect((await app.request(base + 'content-v2', owner, bindings)).status).toBe(200)
  const preview = (fixture: boolean) => app.request(base + 'admin/content-v2', {
    ...owner, method: 'POST', body: JSON.stringify({ action: 'preview', manifest: { fixture } }),
  }, bindings)
  expect((await preview(true)).status).toBe(400)
  expect((await preview(false)).status).toBe(403)
  expect(fetcher.mock.calls[2]?.[0]).toBe(env.SUPABASE_URL + '/rest/v1/rpc/htn_content_v2_admin')
})
