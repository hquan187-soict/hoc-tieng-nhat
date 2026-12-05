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

test('only maps the public pack RPC for the guest reader', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(null))
  vi.stubGlobal('fetch', fetcher)
  const response = await app.request('/api/v1/content', {}, env)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toBeNull()
  expect(fetcher.mock.calls[0]?.[0]).toBe(env.SUPABASE_URL + '/rest/v1/rpc/htn_content_pack')
})

test('fails closed on an upstream redirect without forwarding the server binding', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.redirect('https://other.example.invalid'))
  vi.stubGlobal('fetch', fetcher)
  expect((await app.request('/api/v1/content', {}, env)).status).toBe(503)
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

test('serves the exact fixture audio bytes identified by the public manifest', async () => {
  const response = await app.request('/api/v1/content/audio', {}, env)
  expect(response.status).toBe(200)
  const manifest = await response.json() as { clips: { id: string; language: string; bytes: number; sha256: string }[] }
  expect(manifest.clips.map((track) => track.language)).toEqual(['ja-JP', 'vi-VN'])
  for (const clip of manifest.clips) {
    const audio = await app.request('/api/v1/content/audio/' + clip.id, {}, env)
    expect(audio.headers.get('Content-Type')).toBe('audio/wav')
    const body = Buffer.from(await audio.arrayBuffer())
    expect(body.length).toBe(clip.bytes)
    expect(createHash('sha256').update(body).digest('hex')).toBe(clip.sha256)
  }
  expect((await app.request('/api/v1/content/audio/missing', {}, env)).status).toBe(404)
})
